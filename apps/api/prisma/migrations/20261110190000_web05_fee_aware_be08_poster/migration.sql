-- STORVEX / WEB-05 seller-fee-aware replacement of BE-08 posting function.
-- Intended local DB only. No fee approval, no provider access, no payout authority.
-- Preserves existing NOLOGIN owner / NOLOGIN executor and atomic posting function.
DO $preflight$
DECLARE owner_name text;
BEGIN
 IF current_database()<>'storvex_local' THEN RAISE EXCEPTION 'LOCAL_ONLY'; END IF;
 IF to_regclass('public."MarketplaceWeb05SellerFeePolicy"') IS NULL
 OR to_regclass('public."MarketplaceWeb05PaymentReceiptCustody"') IS NULL
 THEN RAISE EXCEPTION 'FEE_OR_RECEIPT_FOUNDATION_MISSING'; END IF;
 IF to_regprocedure('public."marketplacePostVerifiedPaymentRealSchemaDraft"(text,text)') IS NULL
 THEN RAISE EXCEPTION 'BE08_FUNCTION_MISSING'; END IF;
 SELECT pg_get_userbyid(proowner) INTO owner_name
 FROM pg_proc WHERE oid='public."marketplacePostVerifiedPaymentRealSchemaDraft"(text,text)'::regprocedure;
 IF owner_name <> 'storvex_marketplace_ledger_owner' THEN
 RAISE EXCEPTION 'WRONG_EXISTING_OWNER'; END IF;
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('storvex_marketplace_ledger_owner','be08_restricted_executor')
  AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolinherit OR rolcreaterole OR rolcreatedb))
 THEN RAISE EXCEPTION 'UNSAFE_ROLE'; END IF;
 IF EXISTS (SELECT 1 FROM public."MarketplaceWeb05SellerFeePolicy" WHERE "approvalStatus"='APPROVED')
 THEN RAISE EXCEPTION 'EXISTING_APPROVED_FEE_POLICIES_REQUIRE_SEPARATE_REVIEW'; END IF;
 IF EXISTS (SELECT 1 FROM public."MarketplaceLedgerEvent" WHERE "eventType"='PLATFORM_PAYMENT_ALLOCATION')
 THEN RAISE EXCEPTION 'EXISTING_LEDGER_POSTINGS_REQUIRE_SEPARATE_REVIEW'; END IF;
 IF has_table_privilege('be08_restricted_executor','public."MarketplaceWeb05SellerFeePolicy"','SELECT')
 OR has_table_privilege('be08_restricted_executor','public."MarketplaceLedgerEntry"','INSERT')
 THEN RAISE EXCEPTION 'EXECUTOR_PRIVILEGES_TOO_BROAD'; END IF;
END $preflight$;

-- Grant restricted read to non-login function owner; FORCE RLS remains enabled.
-- No application role or public grants.
GRANT SELECT ON public."MarketplaceWeb05SellerFeePolicy" TO storvex_marketplace_ledger_owner;
CREATE POLICY "web05_be08_ledger_owner_fee_policy_read"
 ON public."MarketplaceWeb05SellerFeePolicy" FOR SELECT
 TO storvex_marketplace_ledger_owner USING (true);

-- BE-08 REAL-SCHEMA POSTING DRAFT. NOT A MIGRATION; NO EXECUTE GRANTS.
-- Preconditions: approved versioned payment-intent snapshots; verified transaction
-- commissionSnapshot generated exclusively from locked payment-intent state;
-- dedicated ledger owner and immutable ledger trigger installed by DB-04.
-- For disposable PostgreSQL review only. LIVE FINANCIAL OPERATIONS DISABLED.
CREATE OR REPLACE FUNCTION public."marketplacePostVerifiedPaymentRealSchemaDraft"(
 p_tenant text,p_verified text
) RETURNS TABLE(disposition text,ledger_event_id text,journal_lines integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE v record; i record; prior record; rate integer; base bigint; commission bigint;
 seller bigint; provider_fee bigint; provider_settlement bigint; fee_text text; settle_text text;
 seller_fee_policy record; event_id text; entries integer; debit_total numeric; credit_total numeric;
 snapshot jsonb; ev_snapshot jsonb;
BEGIN
 IF p_tenant IS NULL OR p_tenant !~ '^[A-Za-z0-9_-]{1,100}$'
 OR p_verified IS NULL OR p_verified !~ '^[A-Za-z0-9_-]{1,100}$' THEN
  RAISE EXCEPTION 'BE08_INVALID_ID' USING ERRCODE='22023'; END IF;
 -- Advisory lock serializes same verification even when the first row is absent.
 PERFORM pg_advisory_xact_lock(hashtextextended('be08:real:'||p_verified,0));
 SELECT * INTO v FROM public."MarketplaceVerifiedTransaction"
 WHERE "id"=p_verified AND "tenantId"=p_tenant FOR UPDATE;
 IF v."id" IS NULL OR v."provider" <> 'FLUTTERWAVE'
  OR v."verifiedAt" IS NULL OR v."amount" <= 0
  OR v."commissionSnapshot" IS NULL THEN
   RAISE EXCEPTION 'BE08_VERIFIED_EVIDENCE_REQUIRED' USING ERRCODE='42501'; END IF;
 SELECT * INTO i FROM public."MarketplacePaymentIntent"
 WHERE "id"=v."intentId" AND "tenantId"=p_tenant FOR UPDATE;
 IF i."id" IS NULL OR i."amount"<>v."amount" OR i."currency"<>v."currency"
 OR i."status" NOT IN ('PROCESSING','POSTED')
 OR i."commissionPolicyId" IS NULL OR i."commissionBaseAmount" IS NULL
 OR i."commissionRateBps" IS NULL OR i."commissionBaseKind" IS NULL
 OR i."commissionApprovedAt" IS NULL OR i."amount"<=0
 OR i."commissionBaseAmount"<0 OR i."commissionBaseAmount">i."amount"
 OR i."commissionRateBps" NOT BETWEEN 0 AND 10000
 OR i."countryCode"<>'RW' OR i."currency"<>'RWF' THEN
  RAISE EXCEPTION 'BE08_INTENT_POLICY_MISMATCH' USING ERRCODE='42501'; END IF;
 -- Snapshot equality is structural: no mutable policy lookup after approval.
 snapshot:=jsonb_build_object(
 'policyId',i."commissionPolicyId",'baseAmount',i."commissionBaseAmount"::text,
 'rateBps',i."commissionRateBps",'baseKind',i."commissionBaseKind",
 'approvedAt',to_char(i."commissionApprovedAt",'YYYY-MM-DD"T"HH24:MI:SS.MS'));
 -- Fee policy and authenticated provider evidence are independent requirements.
 -- A missing fee must NEVER silently be treated as zero.
 IF to_regclass('public."MarketplaceWeb05SellerFeePolicy"') IS NULL
 THEN RAISE EXCEPTION 'BE08_SELLER_FEE_POLICY_SCHEMA_REQUIRED' USING ERRCODE='42501'; END IF;
 SELECT * INTO seller_fee_policy FROM public."MarketplaceWeb05SellerFeePolicy"
 WHERE "tenantId"=p_tenant AND "commissionPolicyId"=i."commissionPolicyId"
   AND "provider"='FLUTTERWAVE' AND "countryCode"='RW' AND "currency"='RWF'
   AND "feeBearer"='SELLER' AND "commissionRateBps"=500
   AND "feeMeasurement"='VERIFIED_PROVIDER_ACTUAL'
   AND "approvalStatus"='APPROVED' AND "approvedAt" IS NOT NULL
   AND "approvedByPlatformUserId" IS NOT NULL FOR SHARE;
 IF seller_fee_policy."id" IS NULL
 THEN RAISE EXCEPTION 'BE08_SELLER_FEE_POLICY_UNAPPROVED' USING ERRCODE='42501'; END IF;
 IF v."evidence" IS NULL OR jsonb_typeof(v."evidence"::jsonb)<>'object'
   OR v."evidence"::jsonb->>'evidenceSource'<>'FLUTTERWAVE_V3_AUTHENTICATED_GET'
   OR v."evidence"::jsonb->>'providerPaymentVerified'<>'true'
   OR v."evidence"::jsonb->>'providerFeeVerified'<>'true'
   OR v."evidence"::jsonb->>'feeBearer'<>'SELLER'
   OR v."evidence"::jsonb->>'reference' IS NULL
   OR v."evidence"::jsonb->>'providerTransactionId' IS DISTINCT FROM v."providerTransactionId"
   OR v."evidence"::jsonb->>'amount' IS DISTINCT FROM v."amount"::text
   OR v."evidence"::jsonb->>'currency' IS DISTINCT FROM v."currency"
 THEN RAISE EXCEPTION 'BE08_VERIFIED_FEE_EVIDENCE_REQUIRED' USING ERRCODE='42501'; END IF;
 fee_text := v."evidence"::jsonb->>'providerFeeAmount';
 settle_text := v."evidence"::jsonb->>'providerSettlementAmount';
 IF fee_text IS NULL OR fee_text !~ '^(0|[1-9][0-9]*)$'
   OR settle_text IS NULL OR settle_text !~ '^(0|[1-9][0-9]*)$'
   OR length(fee_text)>19 OR length(settle_text)>19
 THEN RAISE EXCEPTION 'BE08_FEE_AMOUNT_MALFORMED' USING ERRCODE='22023'; END IF;
 provider_fee := fee_text::bigint;
 provider_settlement := settle_text::bigint;
 IF provider_fee<0 OR provider_settlement<0 OR provider_fee>v."amount"
   OR provider_settlement <> v."amount" - provider_fee
 THEN RAISE EXCEPTION 'BE08_PROVIDER_SETTLEMENT_MISMATCH' USING ERRCODE='42501'; END IF;
 snapshot := snapshot || jsonb_build_object(
   'feePolicyId',seller_fee_policy."id", 'feeBearer','SELLER',
   'providerFeeAmount',provider_fee::text,
   'providerSettlementAmount',provider_settlement::text,
   'providerTransactionId',v."providerTransactionId");
 -- Compare the original commission snapshot separately from the fee-enriched ledger snapshot.
 IF v."commissionSnapshot"::jsonb IS DISTINCT FROM (snapshot - 'feePolicyId' - 'feeBearer' - 'providerFeeAmount' - 'providerSettlementAmount' - 'providerTransactionId') THEN
  RAISE EXCEPTION 'BE08_SNAPSHOT_MISMATCH' USING ERRCODE='42501'; END IF;

 IF NOT EXISTS (
   SELECT 1 FROM public."MarketplaceWeb05PaymentReceiptCustody" c
   WHERE c."tenantId"=p_tenant
     AND c."transactionId"=p_verified
     AND c."provider"='FLUTTERWAVE'
     AND c."providerTransactionId"=v."providerTransactionId"
     AND c."currency"=v."currency"
     AND c."amount"=v."amount"
     AND c."verificationMethod"='PROVIDER_REQUERY'
     AND c."releaseAuthorized"=false
     AND c."verifiedAt" IS NOT NULL
     AND c."payloadSha256" ~ '^[0-9a-f]{64}$'
 ) THEN RAISE EXCEPTION 'BE08_WEB05_PAYMENT_CUSTODY_REQUIRED' USING ERRCODE='42501'; END IF;
 SELECT * INTO prior FROM public."MarketplaceLedgerEvent"
 WHERE "tenantId"=p_tenant AND "verifiedTransactionId"=p_verified;
 IF prior."id" IS NOT NULL THEN
  IF prior."requestId" IS DISTINCT FROM i."requestId"
  OR prior."currency" IS DISTINCT FROM i."currency"
  OR prior."countryCode" IS DISTINCT FROM i."countryCode"
  OR prior."status" IS DISTINCT FROM 'POSTED'
  OR prior."sourceSnapshot"::jsonb IS DISTINCT FROM snapshot THEN
   RAISE EXCEPTION 'BE08_EXISTING_POSTING_CONFLICT' USING ERRCODE='23505'; END IF;
  SELECT count(*)::integer,
  coalesce(sum("amount") FILTER(WHERE "side"='DEBIT'),0),
  coalesce(sum("amount") FILTER(WHERE "side"='CREDIT'),0)
  INTO entries,debit_total,credit_total FROM public."MarketplaceLedgerEntry"
  WHERE "tenantId"=p_tenant AND "eventId"=prior."id";
  IF entries<2 OR debit_total<>credit_total OR debit_total<>provider_settlement THEN
   RAISE EXCEPTION 'BE08_EXISTING_JOURNAL_UNBALANCED'; END IF;
  RETURN QUERY SELECT 'DUPLICATE'::text,prior."id",entries;RETURN;
 END IF;
 IF i."status"<>'PROCESSING' THEN RAISE EXCEPTION 'BE08_NOT_READY'; END IF;
 IF i."commissionBaseKind" NOT IN ('ITEM_SUBTOTAL','GROSS')
 OR (i."commissionBaseKind"='GROSS' AND i."commissionBaseAmount"<>i."amount")
 THEN RAISE EXCEPTION 'BE08_INVALID_BASE'; END IF;
 IF i."commissionRateBps"<>500 OR
    mod(i."commissionBaseAmount"::numeric*i."commissionRateBps",10000)<>0
 THEN RAISE EXCEPTION 'BE08_COMMISSION_NOT_EXACT_RWF' USING ERRCODE='22023'; END IF;
 commission:=(i."commissionBaseAmount"::numeric*i."commissionRateBps"/10000)::bigint;
 -- Fee is deducted from the seller only after independent provider verification.
 IF commission<0 OR commission>v."amount" OR provider_fee>v."amount"-commission THEN RAISE EXCEPTION 'BE08_INVALID_ALLOCATION'; END IF;
 seller:=v."amount"-commission-provider_fee;
 event_id:='be08_'||p_verified;
 INSERT INTO public."MarketplaceLedgerEvent"(
 "id","tenantId","requestId","verifiedTransactionId","eventReference",
 "eventType","countryCode","currency","sourceSnapshot","status","postedAt")
 VALUES(event_id,p_tenant,i."requestId",p_verified,'verified_'||p_verified,
 'PLATFORM_PAYMENT_ALLOCATION',i."countryCode",i."currency",snapshot,'DRAFT',NULL);
 INSERT INTO public."MarketplaceLedgerEntry"("id","eventId","tenantId","accountCode","side","amount")
 VALUES('be08_dr_'||p_verified,event_id,p_tenant,'PROCESSOR_RECEIVABLE','DEBIT',provider_settlement);
 IF seller>0 THEN
 INSERT INTO public."MarketplaceLedgerEntry"("id","eventId","tenantId","accountCode","side","amount")
 VALUES('be08_seller_'||p_verified,event_id,p_tenant,'SELLER_PAYABLE_PENDING','CREDIT',seller); END IF;
 IF commission>0 THEN
 INSERT INTO public."MarketplaceLedgerEntry"("id","eventId","tenantId","accountCode","side","amount")
 VALUES('be08_comm_'||p_verified,event_id,p_tenant,'PLATFORM_COMMISSION_PENDING','CREDIT',commission); END IF;
 SELECT count(*)::integer,
 coalesce(sum("amount") FILTER(WHERE "side"='DEBIT'),0),
 coalesce(sum("amount") FILTER(WHERE "side"='CREDIT'),0)
 INTO entries,debit_total,credit_total FROM public."MarketplaceLedgerEntry"
 WHERE "tenantId"=p_tenant AND "eventId"=event_id;
 IF entries<2 OR debit_total<>credit_total OR debit_total<>provider_settlement THEN
  RAISE EXCEPTION 'BE08_JOURNAL_IMBALANCE';END IF;

 UPDATE public."MarketplaceLedgerEvent"
 SET "status"='POSTED',
     "postedAt"=transaction_timestamp()
 WHERE "id"=event_id AND "tenantId"=p_tenant
   AND "status"='DRAFT';

 IF NOT FOUND THEN
  RAISE EXCEPTION 'BE08_POSTING_TRANSITION_FAILED';
 END IF;

 RETURN QUERY SELECT 'NEW'::text,event_id,entries;
END $fn$;

-- Preserve ownership and function execute boundary. No new EXECUTE grant to login roles.
ALTER FUNCTION public."marketplacePostVerifiedPaymentRealSchemaDraft"(text,text)
 OWNER TO storvex_marketplace_ledger_owner;
REVOKE ALL ON FUNCTION public."marketplacePostVerifiedPaymentRealSchemaDraft"(text,text) FROM PUBLIC;

DO $verify$
DECLARE can_execute boolean; secdef boolean;
BEGIN
 SELECT prosecdef INTO secdef FROM pg_proc
 WHERE oid='public."marketplacePostVerifiedPaymentRealSchemaDraft"(text,text)'::regprocedure;
 IF NOT secdef THEN RAISE EXCEPTION 'POSTING_NOT_SECURITY_DEFINER'; END IF;
 IF NOT has_function_privilege('be08_restricted_executor',
 'public."marketplacePostVerifiedPaymentRealSchemaDraft"(text,text)','EXECUTE')
 THEN RAISE EXCEPTION 'EXECUTOR_MISSING_EXISTING_GRANT'; END IF;
 IF EXISTS (SELECT 1 FROM pg_proc p
 CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
 WHERE p.oid='public."marketplacePostVerifiedPaymentRealSchemaDraft"(text,text)'::regprocedure
 AND acl.grantee=0 AND acl.privilege_type='EXECUTE')
 THEN RAISE EXCEPTION 'POSTING_PUBLIC_EXECUTE'; END IF;
 IF NOT has_table_privilege('storvex_marketplace_ledger_owner',
 'public."MarketplaceWeb05SellerFeePolicy"','SELECT')
 THEN RAISE EXCEPTION 'LEDGER_OWNER_CANNOT_READ_FEE_POLICY'; END IF;
 IF has_table_privilege('be08_restricted_executor',
 'public."MarketplaceWeb05SellerFeePolicy"','SELECT')
 THEN RAISE EXCEPTION 'EXECUTOR_CAN_READ_FEE_POLICY'; END IF;
 IF EXISTS (SELECT 1 FROM public."MarketplaceWeb05SellerFeePolicy" WHERE "approvalStatus"='APPROVED')
 THEN RAISE EXCEPTION 'UNEXPECTED_FEE_POLICY_APPROVAL'; END IF;
 RAISE NOTICE 'PASS: fee-aware BE08 posting installed; NO approved policy or live posting authority';
END $verify$;
