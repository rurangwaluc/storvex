-- STORVEX BE-11 / BACKEND-LOCAL OBSERVABILITY AND NON-FINANCIAL RECOVERY.
-- Development-only schema contract; NOT a production migration.
-- No provider calls, payout authority, settlement approval or application grants.
CREATE TABLE public."MarketplaceBE11RecoveryJob" (
 "id" text PRIMARY KEY, "tenantId" text NOT NULL,
 "reservationId" text NOT NULL, "eventId" text NOT NULL,
 "kind" text NOT NULL CHECK ("kind" IN ('RECONCILIATION_REVIEW','MANUAL_REVIEW','RETRY_REVIEW')),
 "createdAt" timestamptz NOT NULL DEFAULT transaction_timestamp(),
 UNIQUE("tenantId","eventId"),
 FOREIGN KEY ("reservationId","tenantId") REFERENCES public."MarketplaceBE10DryRunReservation"("id","tenantId") ON DELETE RESTRICT,
 FOREIGN KEY ("eventId") REFERENCES public."MarketplaceBE10OperationEvent"("id") ON DELETE RESTRICT
);
CREATE TABLE public."MarketplaceBE11RecoveryDecision" (
 "id" text PRIMARY KEY, "tenantId" text NOT NULL,
 "jobId" text NOT NULL, "reference" text NOT NULL,
 "action" text NOT NULL CHECK ("action" IN ('ACKNOWLEDGED','RETRY_REVIEW_REQUESTED','MANUAL_ESCALATION','RECONCILIATION_REVIEWED')),
 "actorReference" text NOT NULL CHECK("actorReference" ~ '^[A-Za-z0-9_-]{1,100}$'),
 "reasonCode" text NOT NULL CHECK("reasonCode" ~ '^[A-Z_]{3,64}$'),
 "createdAt" timestamptz NOT NULL DEFAULT transaction_timestamp(),
 UNIQUE("tenantId","reference"),
 FOREIGN KEY ("jobId") REFERENCES public."MarketplaceBE11RecoveryJob"("id") ON DELETE RESTRICT
);
-- Immutable evidence, including DB superuser writes except trigger bypass capability.
CREATE FUNCTION public."marketplaceBE11Immutable"() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN RAISE EXCEPTION 'BE11_IMMUTABLE_HISTORY' USING ERRCODE='23514'; END $$;
CREATE TRIGGER "be11_job_immutable" BEFORE UPDATE OR DELETE ON public."MarketplaceBE11RecoveryJob"
 FOR EACH ROW EXECUTE FUNCTION public."marketplaceBE11Immutable"();
CREATE TRIGGER "be11_decision_immutable" BEFORE UPDATE OR DELETE ON public."MarketplaceBE11RecoveryDecision"
 FOR EACH ROW EXECUTE FUNCTION public."marketplaceBE11Immutable"();
ALTER TABLE public."MarketplaceBE11RecoveryJob" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceBE11RecoveryJob" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceBE11RecoveryDecision" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceBE11RecoveryDecision" FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public."MarketplaceBE11RecoveryJob",public."MarketplaceBE11RecoveryDecision" FROM PUBLIC;
GRANT SELECT,INSERT ON public."MarketplaceBE11RecoveryJob",public."MarketplaceBE11RecoveryDecision" TO storvex_marketplace_ledger_owner;
CREATE POLICY "be11_job_owner_read" ON public."MarketplaceBE11RecoveryJob" FOR SELECT TO storvex_marketplace_ledger_owner USING (true);
CREATE POLICY "be11_job_owner_insert" ON public."MarketplaceBE11RecoveryJob" FOR INSERT TO storvex_marketplace_ledger_owner WITH CHECK(true);
CREATE POLICY "be11_decision_owner_read" ON public."MarketplaceBE11RecoveryDecision" FOR SELECT TO storvex_marketplace_ledger_owner USING(true);
CREATE POLICY "be11_decision_owner_insert" ON public."MarketplaceBE11RecoveryDecision" FOR INSERT TO storvex_marketplace_ledger_owner WITH CHECK(true);
GRANT SELECT ON public."MarketplaceBE10DryRunReservation",public."MarketplaceBE10OperationEvent" TO storvex_marketplace_ledger_owner;
-- Lock reservation via row lock; actor remains a server-side trusted reference, never an authorization grant.
CREATE FUNCTION public."marketplaceBE11RecordRecoveryReview"(
 p_tenant text,p_reservation text,p_event text,p_job text,p_kind text,
 p_decision text,p_reference text,p_action text,p_actor text,p_reason_code text
) RETURNS TABLE(disposition text,job_id text,decision_id text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE r record;e record;j record;d record;expected_kind text;
BEGIN
 IF p_tenant IS NULL OR p_tenant !~ '^[A-Za-z0-9_-]{1,100}$'
 OR p_reservation IS NULL OR p_reservation !~ '^[A-Za-z0-9_-]{1,100}$'
 OR p_event IS NULL OR p_event !~ '^[A-Za-z0-9_-]{1,100}$'
 OR p_job IS NULL OR p_job !~ '^[A-Za-z0-9_-]{1,100}$'
 OR p_kind NOT IN ('RECONCILIATION_REVIEW','MANUAL_REVIEW','RETRY_REVIEW')
 OR p_decision IS NULL OR p_decision !~ '^[A-Za-z0-9_-]{1,100}$'
 OR p_reference IS NULL OR p_reference !~ '^[A-Za-z0-9_-]{1,100}$'
 OR p_action NOT IN ('ACKNOWLEDGED','RETRY_REVIEW_REQUESTED','MANUAL_ESCALATION','RECONCILIATION_REVIEWED')
 OR p_actor IS NULL OR p_actor !~ '^[A-Za-z0-9_-]{1,100}$'
 OR p_reason_code IS NULL OR p_reason_code !~ '^[A-Z_]{3,64}$'
 THEN RAISE EXCEPTION 'BE11_INVALID' USING ERRCODE='22023';END IF;
 SELECT * INTO r FROM public."MarketplaceBE10DryRunReservation"
 WHERE "id"=p_reservation AND "tenantId"=p_tenant FOR UPDATE;
 IF NOT FOUND OR r."status"<>'DRY_RUN_RESERVED' THEN RAISE EXCEPTION 'BE11_RESERVATION_DENIED' USING ERRCODE='42501';END IF;
 SELECT * INTO e FROM public."MarketplaceBE10OperationEvent"
 WHERE "id"=p_event AND "tenantId"=p_tenant AND "reservationId"=p_reservation;
 IF NOT FOUND THEN RAISE EXCEPTION 'BE11_SOURCE_EVENT_DENIED' USING ERRCODE='42501';END IF;
 expected_kind:=CASE WHEN e."eventType" IN ('RECONCILIATION_PENDING','RECONCILIATION_MISMATCH') THEN 'RECONCILIATION_REVIEW'
 WHEN e."eventType"='RETRY_DEFERRED' THEN 'RETRY_REVIEW'
 WHEN e."eventType" IN ('MANUAL_REVIEW_REQUESTED','MANUAL_REVIEW_RECORDED') THEN 'MANUAL_REVIEW' END;
 IF expected_kind IS NULL OR expected_kind<>p_kind THEN RAISE EXCEPTION 'BE11_EVENT_KIND_DENIED' USING ERRCODE='42501';END IF;
 SELECT * INTO j FROM public."MarketplaceBE11RecoveryJob" WHERE "tenantId"=p_tenant AND "eventId"=p_event;
 IF FOUND THEN
  IF j."id"<>p_job OR j."reservationId"<>p_reservation OR j."kind"<>p_kind THEN RAISE EXCEPTION 'BE11_JOB_CONFLICT' USING ERRCODE='23505';END IF;
 ELSE
  INSERT INTO public."MarketplaceBE11RecoveryJob"("id","tenantId","reservationId","eventId","kind")
  VALUES(p_job,p_tenant,p_reservation,p_event,p_kind);
 END IF;
 SELECT * INTO d FROM public."MarketplaceBE11RecoveryDecision" WHERE "tenantId"=p_tenant AND "reference"=p_reference;
 IF FOUND THEN
  IF d."id"<>p_decision OR d."jobId"<>p_job OR d."action"<>p_action OR d."actorReference"<>p_actor OR d."reasonCode"<>p_reason_code
  THEN RAISE EXCEPTION 'BE11_DECISION_CONFLICT' USING ERRCODE='23505';END IF;
  RETURN QUERY SELECT 'DUPLICATE'::text,p_job,p_decision;RETURN;
 END IF;
 INSERT INTO public."MarketplaceBE11RecoveryDecision"("id","tenantId","jobId","reference","action","actorReference","reasonCode")
 VALUES(p_decision,p_tenant,p_job,p_reference,p_action,p_actor,p_reason_code);
 RETURN QUERY SELECT 'NEW'::text,p_job,p_decision;
END $fn$;
ALTER FUNCTION public."marketplaceBE11RecordRecoveryReview"(text,text,text,text,text,text,text,text,text,text) OWNER TO storvex_marketplace_ledger_owner;
REVOKE ALL ON FUNCTION public."marketplaceBE11RecordRecoveryReview"(text,text,text,text,text,text,text,text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public."marketplaceBE11Immutable"() FROM PUBLIC;
-- No EXECUTE grant or background worker registration. This is an observation/review queue, NOT an executable retry queue.
