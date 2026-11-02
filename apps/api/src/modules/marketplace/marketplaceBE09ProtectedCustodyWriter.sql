-- BE-09 / protected custody writer for a dedicated trusted evidence worker.
-- A PostgreSQL role is NOT proof of provider authenticity; the worker must
-- independently fetch via the documented Flutterwave v3 API before calling.
-- Not a production migration or authorization to activate marketplace finance.
DO $roles$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='be09_trusted_evidence_worker'
  AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole)
 THEN RAISE EXCEPTION 'BE09_TRUSTED_WORKER_ROLE_REQUIRED'; END IF;
END $roles$;
GRANT USAGE ON SCHEMA public TO be09_trusted_evidence_worker;
GRANT SELECT,INSERT ON public."MarketplaceBE09ProviderOutcomeEvidence"
 TO storvex_marketplace_ledger_owner;
CREATE POLICY "BE09_custody_owner_write" ON public."MarketplaceBE09ProviderOutcomeEvidence"
 FOR ALL TO storvex_marketplace_ledger_owner USING(true) WITH CHECK(true);
GRANT SELECT ON public."MarketplaceVerifiedTransaction" TO storvex_marketplace_ledger_owner;
CREATE FUNCTION public."marketplaceBE09CaptureProviderOutcome"(
 p_id text,p_tenant text,p_transaction text,p_provider_record text,
 p_kind text,p_outcome text,p_amount bigint,p_digest text,p_verified_at timestamptz
) RETURNS TABLE(disposition text,evidence_id text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp
AS $fn$
DECLARE tx record; prior record;
BEGIN
 IF p_id IS NULL OR p_id !~ '^[A-Za-z0-9_-]{1,100}$'
 OR p_tenant IS NULL OR p_tenant !~ '^[A-Za-z0-9_-]{1,100}$'
 OR p_transaction IS NULL OR p_transaction !~ '^[A-Za-z0-9_-]{1,100}$'
 OR p_provider_record IS NULL OR p_provider_record !~ '^[0-9]{1,100}$'
 OR p_kind NOT IN ('REFUND','CHARGEBACK') OR p_kind IS NULL
 OR (p_kind='CHARGEBACK' AND p_outcome NOT IN ('lost','won','reversed'))
 OR (p_kind='REFUND' AND p_outcome NOT IN ('completed-bank-transfer','completed-momo','completed-mpgs','completed-offline','completed-preauth'))
 OR p_outcome IS NULL OR p_amount IS NULL OR p_amount<=0
 OR p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$'
 OR p_verified_at IS NULL OR p_verified_at>transaction_timestamp()+interval '5 minutes'
 THEN RAISE EXCEPTION 'BE09_CUSTODY_INPUT_DENIED' USING ERRCODE='22023'; END IF;
 SELECT * INTO tx FROM public."MarketplaceVerifiedTransaction"
  WHERE "tenantId"=p_tenant AND "id"=p_transaction FOR UPDATE;
 IF NOT FOUND OR tx."provider"<>'FLUTTERWAVE' OR tx."currency"<>'RWF'
 OR p_amount>tx."amount" THEN RAISE EXCEPTION 'BE09_CUSTODY_TRANSACTION_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO prior FROM public."MarketplaceBE09ProviderOutcomeEvidence"
 WHERE "provider"='FLUTTERWAVE' AND "kind"=p_kind
  AND "providerRecordId"=p_provider_record AND "outcome"=p_outcome;
 IF FOUND THEN
  IF prior."id"<>p_id OR prior."tenantId"<>p_tenant OR prior."transactionId"<>p_transaction
   OR prior."amount"<>p_amount OR prior."payloadSha256"<>p_digest
   OR prior."providerTransactionId"<>tx."providerTransactionId"
  THEN RAISE EXCEPTION 'BE09_CUSTODY_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN QUERY SELECT 'DUPLICATE'::text,prior."id"; RETURN;
 END IF;
 INSERT INTO public."MarketplaceBE09ProviderOutcomeEvidence"
 ("id","tenantId","transactionId","provider","providerTransactionId","providerRecordId",
  "kind","outcome","amount","currency","payloadSha256","verifiedAt")
 VALUES(p_id,p_tenant,p_transaction,'FLUTTERWAVE',tx."providerTransactionId",p_provider_record,
 p_kind,p_outcome,p_amount,'RWF',p_digest,p_verified_at);
 RETURN QUERY SELECT 'NEW'::text,p_id;
END $fn$;
ALTER FUNCTION public."marketplaceBE09CaptureProviderOutcome"(text,text,text,text,text,text,bigint,text,timestamptz)
 OWNER TO storvex_marketplace_ledger_owner;
REVOKE ALL ON FUNCTION public."marketplaceBE09CaptureProviderOutcome"(text,text,text,text,text,text,bigint,text,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public."marketplaceBE09CaptureProviderOutcome"(text,text,text,text,text,text,bigint,text,timestamptz)
 TO be09_trusted_evidence_worker;
