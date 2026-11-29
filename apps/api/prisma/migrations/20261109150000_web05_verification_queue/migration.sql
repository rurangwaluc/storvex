-- STORVEX WEB-05: restricted verification-task queue.
-- REVIEW/STAGING ONLY. Never automatically activate a producer or worker.
-- Must run against the existing protected loader + custody installation.
CREATE ROLE storvex_web05_queue_owner NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
CREATE ROLE storvex_web05_queue_producer NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
CREATE TABLE public."MarketplaceWeb05VerificationTask" (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  "tenantId" text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('PAYMENT','TRANSFER')),
  "recordId" text NOT NULL,
  state text NOT NULL DEFAULT 'PENDING' CHECK (state IN ('PENDING','LEASED','DONE','EXHAUSTED')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  "leaseToken" text,
  "leaseUntil" timestamptz,
  "nextAttemptAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
  "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
  "updatedAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT web05_queue_unique UNIQUE ("tenantId",kind,"recordId"),
  CONSTRAINT web05_queue_lease_pair CHECK (("leaseToken" IS NULL) = ("leaseUntil" IS NULL)),
  CONSTRAINT web05_queue_lease_state CHECK (state='LEASED' OR "leaseToken" IS NULL)
);
CREATE INDEX web05_queue_claim ON public."MarketplaceWeb05VerificationTask" ("nextAttemptAt", "createdAt")
  WHERE state IN ('PENDING','LEASED');
ALTER TABLE public."MarketplaceWeb05VerificationTask" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceWeb05VerificationTask" FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public."MarketplaceWeb05VerificationTask" FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO storvex_web05_queue_owner, storvex_web05_queue_producer;
GRANT SELECT,INSERT,UPDATE ON public."MarketplaceWeb05VerificationTask" TO storvex_web05_queue_owner;
CREATE POLICY web05_queue_owner_read ON public."MarketplaceWeb05VerificationTask"
  FOR SELECT TO storvex_web05_queue_owner USING (true);
CREATE POLICY web05_queue_owner_insert ON public."MarketplaceWeb05VerificationTask"
  FOR INSERT TO storvex_web05_queue_owner WITH CHECK (true);
CREATE POLICY web05_queue_owner_update ON public."MarketplaceWeb05VerificationTask"
  FOR UPDATE TO storvex_web05_queue_owner USING (true) WITH CHECK (true);
GRANT EXECUTE ON FUNCTION public."marketplaceWeb05LoadExpected"(text,text,text) TO storvex_web05_queue_owner;
-- Completion requires existing immutable custody, not merely a caller's success flag.
GRANT SELECT ON public."MarketplaceWeb05PaymentReceiptCustody", public."MarketplaceWeb05TransferCustody"
  TO storvex_web05_queue_owner;
CREATE POLICY web05_queue_payment_custody_read ON public."MarketplaceWeb05PaymentReceiptCustody"
  FOR SELECT TO storvex_web05_queue_owner USING (true);
CREATE POLICY web05_queue_transfer_custody_read ON public."MarketplaceWeb05TransferCustody"
  FOR SELECT TO storvex_web05_queue_owner USING (true);


CREATE FUNCTION public."marketplaceWeb05EnqueueVerification"(p_kind text,p_tenant text,p_record text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp
AS $fn$
DECLARE expected jsonb; task record;
BEGIN
  IF p_kind NOT IN ('PAYMENT','TRANSFER') OR p_kind IS NULL OR
     p_tenant IS NULL OR p_tenant !~ '^[A-Za-z0-9_-]{1,100}$' OR
     p_record IS NULL OR p_record !~ '^[A-Za-z0-9_-]{1,100}$' THEN
    RAISE EXCEPTION 'WEB05_QUEUE_INVALID_RECORD' USING ERRCODE='22023';
  END IF;
  -- Trusted loader independently checks the server-side transaction/settlement.
  expected := public."marketplaceWeb05LoadExpected"(p_kind,p_tenant,p_record);
  IF expected IS NULL OR expected->>'tenantId' IS DISTINCT FROM p_tenant OR
     expected->>'recordId' IS DISTINCT FROM p_record OR
     expected->>'kind' IS DISTINCT FROM p_kind OR
     expected->>'status' IS DISTINCT FROM 'AWAITING_PROVIDER_CHECK' THEN
    RAISE EXCEPTION 'WEB05_QUEUE_NOT_ELIGIBLE' USING ERRCODE='42501';
  END IF;
  INSERT INTO public."MarketplaceWeb05VerificationTask" ("tenantId",kind,"recordId")
    VALUES(p_tenant,p_kind,p_record)
    ON CONFLICT ("tenantId",kind,"recordId") DO NOTHING;
  SELECT id,state INTO task FROM public."MarketplaceWeb05VerificationTask"
    WHERE "tenantId"=p_tenant AND kind=p_kind AND "recordId"=p_record;
  RETURN pg_catalog.jsonb_build_object('jobId',task.id::text,'state',task.state,
    'financialReleaseAuthorized',false);
END $fn$;
REVOKE ALL ON FUNCTION public."marketplaceWeb05EnqueueVerification"(text,text,text) FROM PUBLIC;
ALTER FUNCTION public."marketplaceWeb05EnqueueVerification"(text,text,text) OWNER TO storvex_web05_queue_owner;
GRANT EXECUTE ON FUNCTION public."marketplaceWeb05EnqueueVerification"(text,text,text)
  TO storvex_web05_queue_producer;

CREATE FUNCTION public."marketplaceWeb05LeaseVerification"()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp
AS $fn$
DECLARE task record; token text;
BEGIN
  SELECT id,"tenantId",kind,"recordId" INTO task
    FROM public."MarketplaceWeb05VerificationTask"
    WHERE ((state='PENDING' AND "nextAttemptAt"<=clock_timestamp())
       OR (state='LEASED' AND "leaseUntil"<clock_timestamp()))
      AND attempts<5
    ORDER BY "nextAttemptAt","createdAt",id
    FOR UPDATE SKIP LOCKED LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  token:=pg_catalog.replace(pg_catalog.gen_random_uuid()::text,'-','');
  UPDATE public."MarketplaceWeb05VerificationTask"
     SET state='LEASED', attempts=attempts+1, "leaseToken"=token,
       "leaseUntil"=clock_timestamp()+interval '90 seconds', "updatedAt"=clock_timestamp()
   WHERE id=task.id;
  RETURN pg_catalog.jsonb_build_object('jobId',task.id::text,'tenantId',task."tenantId",
    'kind',task.kind,'recordId',task."recordId",'leaseToken',token);
END $fn$;
REVOKE ALL ON FUNCTION public."marketplaceWeb05LeaseVerification"() FROM PUBLIC;
ALTER FUNCTION public."marketplaceWeb05LeaseVerification"() OWNER TO storvex_web05_queue_owner;
GRANT EXECUTE ON FUNCTION public."marketplaceWeb05LeaseVerification"() TO storvex_web05_custody_runtime;

CREATE FUNCTION public."marketplaceWeb05CompleteVerification"(p_job text,p_token text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp
AS $fn$
DECLARE matched integer;
BEGIN
 IF p_job IS NULL OR p_job !~ '^[a-f0-9-]{36}$' OR
    p_token IS NULL OR p_token !~ '^[a-f0-9]{32}$' THEN RETURN false; END IF;
 UPDATE public."MarketplaceWeb05VerificationTask" q
    SET state='DONE', "leaseToken"=NULL,"leaseUntil"=NULL,"updatedAt"=clock_timestamp()
    WHERE q.id=p_job::uuid AND q.state='LEASED' AND q."leaseToken"=p_token
      AND q."leaseUntil">clock_timestamp()
      AND ((q.kind='PAYMENT' AND EXISTS(
        SELECT 1 FROM public."MarketplaceWeb05PaymentReceiptCustody" c
        WHERE c."tenantId"=q."tenantId" AND c."transactionId"=q."recordId"))
        OR (q.kind='TRANSFER' AND EXISTS(
        SELECT 1 FROM public."MarketplaceWeb05TransferCustody" c
        WHERE c."tenantId"=q."tenantId" AND c."settlementId"=q."recordId")));
 GET DIAGNOSTICS matched=ROW_COUNT;
 RETURN matched=1;
END $fn$;
REVOKE ALL ON FUNCTION public."marketplaceWeb05CompleteVerification"(text,text) FROM PUBLIC;
ALTER FUNCTION public."marketplaceWeb05CompleteVerification"(text,text) OWNER TO storvex_web05_queue_owner;
GRANT EXECUTE ON FUNCTION public."marketplaceWeb05CompleteVerification"(text,text) TO storvex_web05_custody_runtime;

CREATE FUNCTION public."marketplaceWeb05RetryVerification"(p_job text,p_token text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp
AS $fn$
DECLARE matched integer;
BEGIN
 IF p_job IS NULL OR p_job !~ '^[a-f0-9-]{36}$' OR
    p_token IS NULL OR p_token !~ '^[a-f0-9]{32}$' THEN RETURN false; END IF;
 UPDATE public."MarketplaceWeb05VerificationTask"
    SET state=CASE WHEN attempts>=5 THEN 'EXHAUSTED' ELSE 'PENDING' END,
        "leaseToken"=NULL,"leaseUntil"=NULL,
        "nextAttemptAt"=clock_timestamp()+pg_catalog.make_interval(secs=>LEAST(3600,30*(2^(attempts-1))::integer)),
        "updatedAt"=clock_timestamp()
    WHERE id=p_job::uuid AND state='LEASED' AND "leaseToken"=p_token
      AND "leaseUntil">clock_timestamp();
 GET DIAGNOSTICS matched=ROW_COUNT;
 RETURN matched=1;
END $fn$;
REVOKE ALL ON FUNCTION public."marketplaceWeb05RetryVerification"(text,text) FROM PUBLIC;
ALTER FUNCTION public."marketplaceWeb05RetryVerification"(text,text) OWNER TO storvex_web05_queue_owner;
GRANT EXECUTE ON FUNCTION public."marketplaceWeb05RetryVerification"(text,text) TO storvex_web05_custody_runtime;
