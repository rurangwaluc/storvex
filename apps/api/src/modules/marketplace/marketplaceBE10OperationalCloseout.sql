-- BE-10 append-only manual intervention and payout dry-run operational decisions.
-- No live transfer, settlement approval or provider authority.
CREATE TABLE public."MarketplaceBE10OperationEvent" (
 "id" text PRIMARY KEY,
 "tenantId" text NOT NULL,
 "reservationId" text NOT NULL,
 "eventReference" text NOT NULL,
 "eventType" text NOT NULL CHECK ("eventType" IN (
   'MANUAL_REVIEW_REQUESTED','MANUAL_REVIEW_RECORDED','RETRY_DEFERRED',
   'RECONCILIATION_PENDING','RECONCILIATION_MISMATCH','DRY_RUN_SIMULATED'
 )),
 "reason" text NOT NULL CHECK (length("reason") BETWEEN 3 AND 200),
 "actorReference" text NOT NULL,
 "createdAt" timestamptz NOT NULL DEFAULT transaction_timestamp(),
 UNIQUE ("tenantId","eventReference"),
 FOREIGN KEY ("reservationId") REFERENCES public."MarketplaceBE10DryRunReservation"("id") ON DELETE RESTRICT
);
CREATE UNIQUE INDEX "be10_dry_run_reservation_tenant" ON public."MarketplaceBE10DryRunReservation"("id","tenantId");
ALTER TABLE public."MarketplaceBE10OperationEvent" ADD CONSTRAINT "be10_event_tenant" FOREIGN KEY ("reservationId","tenantId") REFERENCES public."MarketplaceBE10DryRunReservation"("id","tenantId") ON DELETE RESTRICT;
CREATE TRIGGER "be10_operational_immutable" BEFORE UPDATE OR DELETE
 ON public."MarketplaceBE10OperationEvent" FOR EACH ROW
 EXECUTE FUNCTION public."marketplaceBE10Immutable"();
ALTER TABLE public."MarketplaceBE10OperationEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceBE10OperationEvent" FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public."MarketplaceBE10OperationEvent" FROM PUBLIC;
GRANT SELECT,INSERT ON public."MarketplaceBE10OperationEvent" TO storvex_marketplace_ledger_owner;
CREATE POLICY "be10_operational_owner_select" ON public."MarketplaceBE10OperationEvent" FOR SELECT TO storvex_marketplace_ledger_owner USING (true);
CREATE POLICY "be10_operational_owner_insert" ON public."MarketplaceBE10OperationEvent" FOR INSERT TO storvex_marketplace_ledger_owner WITH CHECK (true);
GRANT SELECT ON public."MarketplaceBE10DryRunReservation" TO storvex_marketplace_ledger_owner;

GRANT SELECT,UPDATE ON public."MarketplaceBE10DryRunReservation" TO storvex_marketplace_ledger_owner;
CREATE POLICY "be10_closeout_owner_lock" ON public."MarketplaceBE10DryRunReservation" FOR UPDATE TO storvex_marketplace_ledger_owner USING (true) WITH CHECK (true);

CREATE FUNCTION public."marketplaceBE10RecordOperationalDecision"(
 p_tenant text,p_reservation text,p_event_id text,p_event_ref text,
 p_type text,p_reason text,p_actor text
) RETURNS TABLE(disposition text,event_id text)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp
AS $fn$
DECLARE r record; old_event record;
BEGIN
 IF p_tenant IS NULL OR p_tenant !~ '^[A-Za-z0-9_-]{1,100}$'
  OR p_reservation IS NULL OR p_reservation !~ '^[A-Za-z0-9_-]{1,100}$'
  OR p_event_id IS NULL OR p_event_id !~ '^[A-Za-z0-9_-]{1,100}$'
  OR p_event_ref IS NULL OR p_event_ref !~ '^[A-Za-z0-9_-]{1,100}$'
  OR p_actor IS NULL OR p_actor !~ '^[A-Za-z0-9_-]{1,100}$'
  OR p_type IS NULL OR p_type NOT IN ('MANUAL_REVIEW_REQUESTED','MANUAL_REVIEW_RECORDED','RETRY_DEFERRED','RECONCILIATION_PENDING','RECONCILIATION_MISMATCH','DRY_RUN_SIMULATED')
  OR p_reason IS NULL OR length(p_reason) NOT BETWEEN 3 AND 200
 THEN RAISE EXCEPTION 'BE10_OPERATION_INVALID' USING ERRCODE='22023'; END IF;
 SELECT * INTO r FROM public."MarketplaceBE10DryRunReservation"
 WHERE "id"=p_reservation AND "tenantId"=p_tenant FOR UPDATE;
 IF NOT FOUND OR r."status"<>'DRY_RUN_RESERVED' THEN
  RAISE EXCEPTION 'BE10_OPERATION_RESERVATION_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO old_event FROM public."MarketplaceBE10OperationEvent"
 WHERE "tenantId"=p_tenant AND "eventReference"=p_event_ref;
 IF FOUND THEN
  IF old_event."id"<>p_event_id OR old_event."reservationId"<>p_reservation
     OR old_event."eventType"<>p_type OR old_event."reason"<>p_reason OR old_event."actorReference"<>p_actor
  THEN RAISE EXCEPTION 'BE10_OPERATION_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN QUERY SELECT 'DUPLICATE'::text,old_event."id";RETURN;
 END IF;
 -- These are observation/review decisions only. They never change payout state.
 INSERT INTO public."MarketplaceBE10OperationEvent"
 ("id","tenantId","reservationId","eventReference","eventType","reason","actorReference")
 VALUES(p_event_id,p_tenant,p_reservation,p_event_ref,p_type,p_reason,p_actor);
 RETURN QUERY SELECT 'NEW'::text,p_event_id;
END $fn$;
ALTER FUNCTION public."marketplaceBE10RecordOperationalDecision"(text,text,text,text,text,text,text) OWNER TO storvex_marketplace_ledger_owner;
REVOKE ALL ON FUNCTION public."marketplaceBE10RecordOperationalDecision"(text,text,text,text,text,text,text) FROM PUBLIC;
-- NO application, operator or executor grants. Temporary test-only grant in disposable DB.
