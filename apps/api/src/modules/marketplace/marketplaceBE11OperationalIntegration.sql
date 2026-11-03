-- BE11 local-only reporting and non-financial review queue. Apply AFTER BE11ProtectedOperations.sql.
-- This is not a production migration. No application EXECUTE grants.
CREATE TABLE public."MarketplaceBE11ReviewClaim" (
 "id" text PRIMARY KEY,
 "tenantId" text NOT NULL,
 "jobId" text NOT NULL,
 "claimReference" text NOT NULL,
 "actorReference" text NOT NULL CHECK ("actorReference" ~ '^[A-Za-z0-9_-]{1,100}$'),
 "attempt" integer NOT NULL CHECK ("attempt" BETWEEN 1 AND 3),
 "claimedAt" timestamptz NOT NULL DEFAULT transaction_timestamp(),
 "leaseUntil" timestamptz NOT NULL,
 UNIQUE ("tenantId","claimReference"),
 UNIQUE ("tenantId","jobId","attempt"),
 CHECK ("leaseUntil">"claimedAt" AND "leaseUntil"<="claimedAt"+interval '5 minutes'),
 FOREIGN KEY ("jobId") REFERENCES public."MarketplaceBE11RecoveryJob"("id") ON DELETE RESTRICT
);
CREATE TRIGGER "be11_claim_immutable" BEFORE UPDATE OR DELETE ON public."MarketplaceBE11ReviewClaim"
 FOR EACH ROW EXECUTE FUNCTION public."marketplaceBE11Immutable"();
ALTER TABLE public."MarketplaceBE11ReviewClaim" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceBE11ReviewClaim" FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public."MarketplaceBE11ReviewClaim" FROM PUBLIC;
GRANT SELECT,INSERT ON public."MarketplaceBE11ReviewClaim" TO storvex_marketplace_ledger_owner;
CREATE POLICY "be11_claim_owner_read" ON public."MarketplaceBE11ReviewClaim" FOR SELECT TO storvex_marketplace_ledger_owner USING(true);
CREATE POLICY "be11_claim_owner_insert" ON public."MarketplaceBE11ReviewClaim" FOR INSERT TO storvex_marketplace_ledger_owner WITH CHECK(true);
-- FOR UPDATE locking requires UPDATE permission; no update is allowed by immutable trigger.
GRANT UPDATE ON public."MarketplaceBE11RecoveryJob" TO storvex_marketplace_ledger_owner;
CREATE POLICY "be11_job_owner_lock" ON public."MarketplaceBE11RecoveryJob" FOR UPDATE TO storvex_marketplace_ledger_owner USING(true) WITH CHECK(true);
CREATE FUNCTION public."marketplaceBE11ClaimReview"(
 p_tenant text,p_job text,p_claim text,p_reference text,p_actor text
) RETURNS TABLE(disposition text,claim_id text,attempt integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE j record; prior record; previous record; n integer;
BEGIN
 IF p_tenant IS NULL OR p_tenant !~ '^[A-Za-z0-9_-]{1,100}$'
 OR p_job IS NULL OR p_job !~ '^[A-Za-z0-9_-]{1,100}$'
 OR p_claim IS NULL OR p_claim !~ '^[A-Za-z0-9_-]{1,100}$'
 OR p_reference IS NULL OR p_reference !~ '^[A-Za-z0-9_-]{1,100}$'
 OR p_actor IS NULL OR p_actor !~ '^[A-Za-z0-9_-]{1,100}$'
 THEN RAISE EXCEPTION 'BE11_CLAIM_INVALID' USING ERRCODE='22023'; END IF;
 SELECT * INTO j FROM public."MarketplaceBE11RecoveryJob" WHERE "id"=p_job AND "tenantId"=p_tenant FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'BE11_CLAIM_JOB_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO prior FROM public."MarketplaceBE11ReviewClaim"
 WHERE "tenantId"=p_tenant AND "claimReference"=p_reference;
 IF FOUND THEN
  IF prior."id"<>p_claim OR prior."jobId"<>p_job OR prior."actorReference"<>p_actor
  THEN RAISE EXCEPTION 'BE11_CLAIM_REFERENCE_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN QUERY SELECT 'DUPLICATE'::text,prior."id",prior."attempt"; RETURN;
 END IF;
 SELECT * INTO previous FROM public."MarketplaceBE11ReviewClaim"
 WHERE "tenantId"=p_tenant AND "jobId"=p_job ORDER BY "attempt" DESC LIMIT 1;
 IF FOUND AND previous."leaseUntil">transaction_timestamp() THEN
  RAISE EXCEPTION 'BE11_CLAIM_ACTIVE_LEASE' USING ERRCODE='42501'; END IF;
 n:=CASE WHEN FOUND THEN previous."attempt"+1 ELSE 1 END;
 IF n>3 THEN RAISE EXCEPTION 'BE11_REVIEW_ATTEMPTS_EXHAUSTED' USING ERRCODE='42501'; END IF;
 INSERT INTO public."MarketplaceBE11ReviewClaim"("id","tenantId","jobId","claimReference","actorReference","attempt","leaseUntil")
 VALUES(p_claim,p_tenant,p_job,p_reference,p_actor,n,transaction_timestamp()+interval '5 minutes');
 RETURN QUERY SELECT 'NEW'::text,p_claim,n;
END $fn$;
ALTER FUNCTION public."marketplaceBE11ClaimReview"(text,text,text,text,text) OWNER TO storvex_marketplace_ledger_owner;
REVOKE ALL ON FUNCTION public."marketplaceBE11ClaimReview"(text,text,text,text,text) FROM PUBLIC;
-- Read-only aggregate source. Results are scoped to the tenant given by a trusted server caller.
CREATE FUNCTION public."marketplaceBE11ReadOperationalCounts"(p_tenant text)
RETURNS TABLE(reservations bigint,manual_reviews bigint,deferred_retries bigint,reconciliation_mismatches bigint,pending_reconciliations bigint,review_jobs bigint,claimed_reviews bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
BEGIN
 IF p_tenant IS NULL OR p_tenant !~ '^[A-Za-z0-9_-]{1,100}$' THEN
  RAISE EXCEPTION 'BE11_REPORT_TENANT_INVALID' USING ERRCODE='22023'; END IF;
 RETURN QUERY SELECT
  (SELECT count(*) FROM public."MarketplaceBE10DryRunReservation" r WHERE r."tenantId"=p_tenant),
  (SELECT count(*) FROM public."MarketplaceBE10OperationEvent" e WHERE e."tenantId"=p_tenant AND e."eventType" IN ('MANUAL_REVIEW_REQUESTED','MANUAL_REVIEW_RECORDED')),
  (SELECT count(*) FROM public."MarketplaceBE10OperationEvent" e WHERE e."tenantId"=p_tenant AND e."eventType"='RETRY_DEFERRED'),
  (SELECT count(*) FROM public."MarketplaceBE10OperationEvent" e WHERE e."tenantId"=p_tenant AND e."eventType"='RECONCILIATION_MISMATCH'),
  (SELECT count(*) FROM public."MarketplaceBE10OperationEvent" e WHERE e."tenantId"=p_tenant AND e."eventType"='RECONCILIATION_PENDING'),
  (SELECT count(*) FROM public."MarketplaceBE11RecoveryJob" j WHERE j."tenantId"=p_tenant),
  (SELECT count(*) FROM public."MarketplaceBE11ReviewClaim" c WHERE c."tenantId"=p_tenant);
END $fn$;
ALTER FUNCTION public."marketplaceBE11ReadOperationalCounts"(text) OWNER TO storvex_marketplace_ledger_owner;
REVOKE ALL ON FUNCTION public."marketplaceBE11ReadOperationalCounts"(text) FROM PUBLIC;
-- Nothing here starts a worker, sends an alert or changes a settlement/provider state.


-- BE-11 / Restricted, non-financial recovery entrypoints.
-- The original internal functions remain unavailable to the
-- application login. No finance or provider function is granted.

CREATE FUNCTION public."marketplaceBE11AuthorizedRecordReview"(
  p_tenant text,
  p_reservation text,
  p_event text,
  p_job text,
  p_kind text,
  p_decision text,
  p_reference text,
  p_action text,
  p_actor text,
  p_reason_code text,
  p_session text,
  p_token text
)
RETURNS TABLE(
  disposition text,
  job_id text,
  decision_id text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,pg_temp
AS $be11$
BEGIN

  IF p_tenant IS NULL
     OR p_actor IS NULL
     OR p_session IS NULL
     OR p_token IS NULL
     OR p_tenant !~ '^[A-Za-z0-9_-]{1,100}$'
     OR p_actor !~ '^[A-Za-z0-9_-]{1,100}$'
     OR p_session !~ '^[A-Za-z0-9_-]{1,100}$'
     OR p_token !~ '^[A-Za-z0-9_-]{1,100}$'
     OR NOT EXISTS (
       SELECT 1
       FROM public."User" u
       JOIN public."UserSession" sess
         ON sess."userId"=u.id
        AND sess."tenantId"=u."tenantId"
       JOIN public."Tenant" tenant
         ON tenant.id=u."tenantId"
       WHERE u.id=p_actor
         AND u."tenantId"=p_tenant
         AND u.role::text='OWNER'
         AND u.is_active=true
         AND sess.id=p_session
         AND sess."tokenId"=p_token
         AND sess."isRevoked"=false
         AND sess."expiresAt">transaction_timestamp()
         AND tenant.status::text='ACTIVE'
     )
  THEN
    RAISE EXCEPTION 'BE11_RECOVERY_AUTHORIZATION_DENIED'
      USING ERRCODE='42501';
  END IF;

  RETURN QUERY
  SELECT *
  FROM public."marketplaceBE11RecordRecoveryReview"(
    p_tenant,p_reservation,p_event,p_job,p_kind,
    p_decision,p_reference,p_action,p_actor,p_reason_code
  );
END
$be11$;

ALTER FUNCTION
  public."marketplaceBE11AuthorizedRecordReview"(
    text,text,text,text,text,text,text,text,text,text,text,text
  )
OWNER TO storvex_marketplace_ledger_owner;

REVOKE ALL ON FUNCTION
  public."marketplaceBE11AuthorizedRecordReview"(
    text,text,text,text,text,text,text,text,text,text,text,text
  )
FROM PUBLIC;

CREATE FUNCTION public."marketplaceBE11AuthorizedClaimReview"(
  p_tenant text,
  p_job text,
  p_claim text,
  p_reference text,
  p_actor text,
  p_session text,
  p_token text
)
RETURNS TABLE(
  disposition text,
  claim_id text,
  attempt integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,pg_temp
AS $be11$
BEGIN

  IF p_tenant IS NULL
     OR p_actor IS NULL
     OR p_session IS NULL
     OR p_token IS NULL
     OR p_tenant !~ '^[A-Za-z0-9_-]{1,100}$'
     OR p_actor !~ '^[A-Za-z0-9_-]{1,100}$'
     OR p_session !~ '^[A-Za-z0-9_-]{1,100}$'
     OR p_token !~ '^[A-Za-z0-9_-]{1,100}$'
     OR NOT EXISTS (
       SELECT 1
       FROM public."User" u
       JOIN public."UserSession" sess
         ON sess."userId"=u.id
        AND sess."tenantId"=u."tenantId"
       JOIN public."Tenant" tenant
         ON tenant.id=u."tenantId"
       WHERE u.id=p_actor
         AND u."tenantId"=p_tenant
         AND u.role::text='OWNER'
         AND u.is_active=true
         AND sess.id=p_session
         AND sess."tokenId"=p_token
         AND sess."isRevoked"=false
         AND sess."expiresAt">transaction_timestamp()
         AND tenant.status::text='ACTIVE'
     )
  THEN
    RAISE EXCEPTION 'BE11_RECOVERY_AUTHORIZATION_DENIED'
      USING ERRCODE='42501';
  END IF;

  RETURN QUERY
  SELECT *
  FROM public."marketplaceBE11ClaimReview"(
    p_tenant,p_job,p_claim,p_reference,p_actor
  );
END
$be11$;

ALTER FUNCTION
  public."marketplaceBE11AuthorizedClaimReview"(
    text,text,text,text,text,text,text
  )
OWNER TO storvex_marketplace_ledger_owner;

REVOKE ALL ON FUNCTION
  public."marketplaceBE11AuthorizedClaimReview"(
    text,text,text,text,text,text,text
  )
FROM PUBLIC;

-- No application EXECUTE grants in this schema.
-- Provision a dedicated restricted login separately.
-- No financial retries, transfers, settlements or payouts.
