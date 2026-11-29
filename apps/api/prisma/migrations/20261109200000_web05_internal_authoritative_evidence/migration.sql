-- Local-only installation. Refuse unexpected auth reader and financial schema.
DO $pre$
DECLARE r text; t text; n integer;
BEGIN
 IF current_database() <> 'storvex_local' THEN RAISE EXCEPTION 'WRONG_DATABASE'; END IF;
 IF to_regprocedure('public."marketplaceWeb05ClassifyOrderEvidence"(text,text)') IS NOT NULL THEN RAISE EXCEPTION 'CLASSIFIER_EXISTS_REVIEW_REQUIRED'; END IF;
 IF to_regprocedure('public."marketplaceSellerFinancialSummaryByOrder"(text,text,text,text,text)') IS NULL THEN RAISE EXCEPTION 'PROTECTED_OWNER_READER_MISSING'; END IF;
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='storvex_web05_evidence_owner') THEN RAISE EXCEPTION 'EVIDENCE_OWNER_ALREADY_EXISTS'; END IF;
 FOREACH r IN ARRAY ARRAY['storvex_web05_function_owner','storvex_web05_runtime'] LOOP
   IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r AND NOT rolcanlogin AND NOT rolbypassrls AND NOT rolsuper AND NOT rolcreaterole) THEN
      RAISE EXCEPTION 'REQUIRED_RESTRICTED_ROLE_MISSING: %',r; END IF;
 END LOOP;
 IF (SELECT proowner FROM pg_proc WHERE oid='public."marketplaceSellerFinancialSummaryByOrder"(text,text,text,text,text)'::regprocedure)
       <> 'storvex_web05_function_owner'::regrole THEN RAISE EXCEPTION 'READER_OWNER_UNEXPECTED'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid='public."marketplaceSellerFinancialSummaryByOrder"(text,text,text,text,text)'::regprocedure AND prosecdef AND pg_get_functiondef(oid) LIKE '%settlementReconciled%') THEN RAISE EXCEPTION 'READER_CONTRACT_UNEXPECTED'; END IF;
 FOREACH t IN ARRAY ARRAY['MarketplacePaymentIntent','MarketplaceVerifiedTransaction','MarketplaceCommissionPolicy','MarketplaceWeb05PaymentReceiptCustody','MarketplaceLedgerEvent','MarketplaceLedgerEntry','MarketplaceRefund','MarketplaceSettlementItem'] LOOP
   IF to_regclass(format('public.%I',t)) IS NULL THEN RAISE EXCEPTION 'REQUIRED_TABLE_MISSING: %',t; END IF;
   -- A blanket restrictive policy can silently veto a named-owner SELECT policy.
   IF EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename=t
      AND permissive='RESTRICTIVE' AND 'public'=ANY(roles) AND cmd IN ('ALL','SELECT') AND qual='false') THEN
       RAISE EXCEPTION 'UNREVIEWED_RESTRICTIVE_DENY: %',t;
   END IF;
 END LOOP;
 IF EXISTS (SELECT 1 FROM public."_prisma_migrations" WHERE migration_name='20261109200000_web05_internal_authoritative_evidence') THEN
   RAISE EXCEPTION 'MIGRATION_ALREADY_APPLIED'; END IF;
END $pre$;
-- This is an internal service owner; no login and no browser/runtime grants.
CREATE ROLE storvex_web05_evidence_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
GRANT USAGE ON SCHEMA public TO storvex_web05_evidence_owner;
GRANT SELECT ON public."MarketplacePaymentIntent",public."MarketplaceVerifiedTransaction",
 public."MarketplaceCommissionPolicy",public."MarketplaceWeb05PaymentReceiptCustody",
 public."MarketplaceLedgerEvent",public."MarketplaceLedgerEntry",
 public."MarketplaceRefund",public."MarketplaceSettlementItem"
 TO storvex_web05_evidence_owner;
-- An RLS-enabled table needs an explicit policy for this isolated owner.
-- Existing FORCE RLS and all other roles' policies are left unchanged.
DO $p$
DECLARE t text;
BEGIN
 FOR t IN SELECT unnest(ARRAY['MarketplacePaymentIntent','MarketplaceVerifiedTransaction',
   'MarketplaceCommissionPolicy','MarketplaceWeb05PaymentReceiptCustody',
   'MarketplaceLedgerEvent','MarketplaceLedgerEntry','MarketplaceRefund','MarketplaceSettlementItem']) LOOP
   IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relname=t AND c.relrowsecurity) THEN
      EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO storvex_web05_evidence_owner USING (true)',
        'web05_evidence_owner_read',t);
   END IF;
 END LOOP;
END $p$;
-- STORVEX WEB-05 / restricted evidence classification, NOT financial release.
-- Exact financial attribution is intentionally withheld until verified refund,
-- reconciliation, provider-fee, and settlement contracts have been approved.
-- This helper lives under a NOLOGIN function owner; it has no grants to runtime.
-- It may be invoked only by the independently authorised financial reader.
CREATE OR REPLACE FUNCTION public."marketplaceWeb05ClassifyOrderEvidence"(
  p_tenant text, p_order text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $evidence$
DECLARE
  v_payment_count bigint;
  v_posted_count bigint;
  v_refund_count bigint;
  v_settlement_count bigint;
  v_receipt_count bigint;
  v_mismatch_count bigint;
  v_distinct_accounts bigint;
  v_ledger_count bigint;
  v_policy_count bigint;
  v_debits numeric;
  v_credits numeric;
  v_gross numeric;
  v_fee numeric;
  v_payable numeric;
  v_intent record;
  v_tx record;
  v_event record;
BEGIN
  IF p_tenant IS NULL OR p_tenant !~ '^[A-Za-z0-9_-]{1,128}$'
     OR p_order IS NULL OR p_order !~ '^[A-Za-z0-9_-]{1,128}$'
  THEN RETURN NULL; END IF;

  -- Multiple payments (including attempted retries) cannot be simplified
  -- into one seller balance without a complete allocation reconciliation.
  SELECT count(*) INTO v_payment_count
  FROM public."MarketplacePaymentIntent" i
  WHERE i."tenantId"=p_tenant AND i."requestId"=p_order;
  IF v_payment_count <> 1 THEN RETURN jsonb_build_object('eligible',false,'reason','PAYMENT_COUNT'); END IF;

  SELECT * INTO v_intent
  FROM public."MarketplacePaymentIntent" i
  WHERE i."tenantId"=p_tenant AND i."requestId"=p_order;
  SELECT count(*) INTO v_posted_count
  FROM public."MarketplaceVerifiedTransaction" v
  WHERE v."tenantId"=p_tenant AND v."intentId"=v_intent.id;
  IF v_posted_count <> 1 THEN RETURN jsonb_build_object('eligible',false,'reason','VERIFIED_COUNT'); END IF;
  SELECT * INTO v_tx FROM public."MarketplaceVerifiedTransaction" v
  WHERE v."tenantId"=p_tenant AND v."intentId"=v_intent.id;

  IF v_intent.currency <> 'RWF' OR v_intent."countryCode" <> 'RW'
     OR v_intent.status NOT IN ('PROCESSING','POSTED')
     OR v_intent."commissionPolicyId" IS NULL
     OR v_intent."commissionBaseAmount" IS NULL
     OR v_intent."commissionRateBps" IS DISTINCT FROM 500
     OR v_intent."commissionBaseKind" IS DISTINCT FROM 'ITEM_SUBTOTAL'
     OR v_intent."commissionApprovedAt" IS NULL
     OR v_intent.amount <= 0 OR v_intent."commissionBaseAmount" < 0
     OR v_intent."commissionBaseAmount" > v_intent.amount
     OR v_tx.provider <> 'FLUTTERWAVE' OR v_tx."verifiedAt" IS NULL
     OR v_tx.amount IS DISTINCT FROM v_intent.amount
     OR v_tx.currency IS DISTINCT FROM v_intent.currency
  THEN RETURN jsonb_build_object('eligible',false,'reason','INTENT_MISMATCH'); END IF;

  SELECT count(*) INTO v_policy_count FROM public."MarketplaceCommissionPolicy" p
  WHERE p.id=v_intent."commissionPolicyId" AND p."tenantId"=p_tenant
    AND p."rateBps"=500 AND p."commissionBase"='ITEM_SUBTOTAL'
    AND p.currency='RWF' AND p."countryCode"='RW'
    AND p.status='APPROVED' AND p."approvedAt" IS NOT NULL
    AND p."approvedByPlatformUserId" IS NOT NULL
    AND p."effectiveFrom" <= v_tx."verifiedAt"
    AND p."approvedAt" <= v_tx."verifiedAt"
    AND p."cancelledAt" IS NULL;
  IF v_policy_count <> 1 OR v_intent."commissionApprovedAt" IS DISTINCT FROM
    (SELECT p."approvedAt" FROM public."MarketplaceCommissionPolicy" p
     WHERE p.id=v_intent."commissionPolicyId" AND p."tenantId"=p_tenant)
  THEN RETURN jsonb_build_object('eligible',false,'reason','POLICY_NOT_APPROVED'); END IF;

  IF v_tx."commissionSnapshot"::jsonb IS DISTINCT FROM jsonb_build_object(
    'policyId',v_intent."commissionPolicyId",
    'baseAmount',v_intent."commissionBaseAmount"::text,
    'rateBps',v_intent."commissionRateBps",
    'baseKind',v_intent."commissionBaseKind",
    'approvedAt',to_char(v_intent."commissionApprovedAt",'YYYY-MM-DD"T"HH24:MI:SS.MS'))
  THEN RETURN jsonb_build_object('eligible',false,'reason','POLICY_SNAPSHOT'); END IF;

  SELECT count(*) INTO v_receipt_count
  FROM public."MarketplaceWeb05PaymentReceiptCustody" c
  WHERE c."tenantId"=p_tenant AND c."transactionId"=v_tx.id
    AND c.provider='FLUTTERWAVE'
    AND c."providerTransactionId"=v_tx."providerTransactionId"
    AND c.currency='RWF' AND c.amount=v_tx.amount
    AND c."verificationMethod"='PROVIDER_REQUERY'
    AND c."verifiedAt" IS NOT NULL
    AND c."payloadSha256" ~ '^[0-9a-f]{64}$'
    AND c."releaseAuthorized"=false;
  IF v_receipt_count <> 1 THEN RETURN jsonb_build_object('eligible',false,'reason','CUSTODY'); END IF;

  SELECT count(*) INTO v_ledger_count FROM public."MarketplaceLedgerEvent" e
  WHERE e."tenantId"=p_tenant AND e."requestId"=p_order;
  IF v_ledger_count <> 1 THEN RETURN jsonb_build_object('eligible',false,'reason','LEDGER_COUNT'); END IF;
  SELECT * INTO v_event FROM public."MarketplaceLedgerEvent" e
  WHERE e."tenantId"=p_tenant AND e."requestId"=p_order;
  IF v_event."verifiedTransactionId" IS DISTINCT FROM v_tx.id
     OR v_event.status <> 'POSTED' OR v_event."postedAt" IS NULL
     OR v_event.currency <> 'RWF' OR v_event."countryCode" <> 'RW'
     OR v_event."eventType" <> 'PLATFORM_PAYMENT_ALLOCATION'
     OR v_event."sourceSnapshot"::jsonb IS DISTINCT FROM v_tx."commissionSnapshot"::jsonb
  THEN RETURN jsonb_build_object('eligible',false,'reason','LEDGER_SOURCE'); END IF;

  v_gross:=v_intent.amount;
  v_fee:=floor((v_intent."commissionBaseAmount"::numeric * 500 + 5000)/10000);
  v_payable:=v_gross-v_fee;
  SELECT count(*),
    count(DISTINCT e."accountCode"),
    coalesce(sum(e.amount) FILTER(WHERE e.side='DEBIT'),0),
    coalesce(sum(e.amount) FILTER(WHERE e.side='CREDIT'),0),
    count(*) FILTER(WHERE NOT (
      (e."accountCode"='PROCESSOR_RECEIVABLE' AND e.side='DEBIT' AND e.amount=v_gross)
      OR (e."accountCode"='SELLER_PAYABLE_PENDING' AND e.side='CREDIT' AND e.amount=v_payable AND v_payable>0)
      OR (e."accountCode"='PLATFORM_COMMISSION_PENDING' AND e.side='CREDIT' AND e.amount=v_fee AND v_fee>0)))
    INTO v_ledger_count,v_distinct_accounts,v_debits,v_credits,v_mismatch_count
  FROM public."MarketplaceLedgerEntry" e
  WHERE e."tenantId"=p_tenant AND e."eventId"=v_event.id;
  IF v_ledger_count <> (1+(v_fee>0)::integer+(v_payable>0)::integer)
     OR v_distinct_accounts <> v_ledger_count
     OR v_mismatch_count <> 0 OR v_debits <> v_gross OR v_credits <> v_gross
  THEN RETURN jsonb_build_object('eligible',false,'reason','LEDGER_NOT_BALANCED'); END IF;

  SELECT count(*) INTO v_refund_count FROM public."MarketplaceRefund" r
  WHERE r."tenantId"=p_tenant AND r."transactionId"=v_tx.id;
  SELECT count(*) INTO v_settlement_count FROM public."MarketplaceSettlementItem" si
  WHERE si."tenantId"=p_tenant AND si."transactionId"=v_tx.id;
  IF v_refund_count>0 OR v_settlement_count>0 THEN
    -- Refund and settlement allocations need their own verified ledger chains.
    RETURN jsonb_build_object('eligible',false,'reason','ADJUSTMENT_REQUIRES_RECONCILIATION');
  END IF;
  -- No payout or transfer is attested: this is only an internal payment
  -- evidence classification. Provider fees are not yet reconciled.
  RETURN jsonb_build_object(
    'eligible',true,'classification','VERIFIED_POSTED_UNSETTLED',
    'currency','RWF','tenantId',p_tenant,'requestId',p_order,
    'commissionRateBps',500,
    'gross',v_gross::bigint::text,
    'commission',v_fee::bigint::text,
    'sellerBeforeProviderFees',v_payable::bigint::text,
    'refundVerified',false,'settlementVerified',false,
    'providerFeesReconciled',false,'authoritativeEvidenceVerified',false
  );
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$evidence$;
ALTER FUNCTION public."marketplaceWeb05ClassifyOrderEvidence"(text,text)
  OWNER TO storvex_web05_evidence_owner;
REVOKE ALL ON FUNCTION public."marketplaceWeb05ClassifyOrderEvidence"(text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public."marketplaceWeb05ClassifyOrderEvidence"(text,text) FROM storvex_web05_runtime;
GRANT EXECUTE ON FUNCTION public."marketplaceWeb05ClassifyOrderEvidence"(text,text) TO storvex_web05_function_owner;
CREATE OR REPLACE FUNCTION public."marketplaceSellerFinancialSummaryByOrder"(
  p_tenant text, p_order text, p_account text, p_membership text,
  p_raw_session text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $web05_financial_read$
DECLARE
  v_account record;
  v_session record;
  v_member record;
  v_tenant record;
  v_request record;
  v_classification jsonb;
BEGIN
  -- Validate all client-side routing identifiers before any protected read.
  IF p_tenant IS NULL OR p_tenant !~ '^[A-Za-z0-9_-]{1,128}$'
     OR p_order IS NULL OR p_order !~ '^[A-Za-z0-9_-]{1,128}$'
     OR p_account IS NULL OR p_account !~ '^[A-Za-z0-9_-]{1,128}$'
     OR p_membership IS NULL OR p_membership !~ '^[A-Za-z0-9_-]{1,128}$'
     OR p_raw_session IS NULL OR p_raw_session !~ '^[a-f0-9]{64}$'
  THEN RETURN NULL; END IF;

  -- All identity checks occur under locks, matching WEB-04's revocation ordering.
  SELECT a.id, a.status, a."emailVerifiedAt"
    INTO v_account
    FROM public."StorvexAccount" a
    WHERE a.id = p_account
    FOR UPDATE;
  SELECT s.id, s."isRevoked", s."expiresAt"
    INTO v_session
    FROM public."StorvexAccountSession" s
    WHERE s."accountId" = p_account
      AND s."tokenId" = encode(sha256(convert_to(p_raw_session, 'UTF8')), 'hex')
    FOR UPDATE;
  SELECT m.id, m.role::text AS role, m.status::text AS status
    INTO v_member
    FROM public."StorvexBusinessMembership" m
    WHERE m.id = p_membership
      AND m."accountId" = p_account
      AND m."tenantId" = p_tenant
    FOR UPDATE;
  SELECT t.id, t.status::text AS status
    INTO v_tenant
    FROM public."Tenant" t
    WHERE t.id = p_tenant
    FOR UPDATE;

  IF v_account.id IS NULL OR v_account.status <> 'ACTIVE'
     OR v_account."emailVerifiedAt" IS NULL
     OR v_session.id IS NULL OR v_session."isRevoked" IS DISTINCT FROM false
     OR v_session."expiresAt" <= transaction_timestamp()
     OR v_member.id IS NULL OR v_member.role <> 'OWNER'
     OR v_member.status <> 'ACTIVE'
     OR v_tenant.id IS NULL OR v_tenant.status <> 'ACTIVE'
  THEN RETURN NULL; END IF;

  SELECT r.id, r."tenantId", r.currency
    INTO v_request
    FROM public."MarketplaceRequest" r
    WHERE r.id = p_order AND r."tenantId" = p_tenant;
  IF NOT FOUND THEN RETURN NULL; END IF;

  -- NO financial numbers are attested here. A verified payment -> posted and
  -- balanced ledger -> approved/effective policy -> exact account registry ->
  -- reconciled settlement -> independently verified transfer chain must be
  -- accepted in isolated PostgreSQL tests before enabling any amounts.
  -- Existing JS boundary sees false attestations and returns NOT_AVAILABLE.
  -- Only after live account, session, membership, tenant and order checks.
  -- Internal classifier returns no financial-release attestation.
  v_classification := public."marketplaceWeb05ClassifyOrderEvidence"(p_tenant,p_order);
  RETURN jsonb_build_object(
    'tenantId', p_tenant,
    'currency', v_request.currency,
    'evidenceClassification', CASE WHEN v_classification->>'eligible' = 'true'
       THEN 'VERIFIED_POSTED_UNSETTLED' ELSE 'NOT_AVAILABLE' END,
    'paymentVerified', false,
    'ledgerBalanced', false,
    'ledgerPosted', false,
    'accountRegistryVerified', false,
    'settlementReconciled', false,
    'authoritativeEvidenceVerified', false
  );
EXCEPTION WHEN OTHERS THEN
  -- No exception detail or protected financial data escapes.
  RETURN NULL;
END;
$web05_financial_read$;
-- No function is granted to PUBLIC or web/API/worker runtime.
REVOKE ALL ON FUNCTION public."marketplaceWeb05ClassifyOrderEvidence"(text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public."marketplaceWeb05ClassifyOrderEvidence"(text,text) FROM storvex_web05_runtime;
REVOKE ALL ON FUNCTION public."marketplaceSellerFinancialSummaryByOrder"(text,text,text,text,text) FROM PUBLIC;
DO $v$
DECLARE t text;
BEGIN
 IF NOT has_function_privilege('storvex_web05_function_owner', 'public."marketplaceWeb05ClassifyOrderEvidence"(text,text)','EXECUTE') THEN RAISE EXCEPTION 'INTERNAL_CALL_NOT_GRANTED'; END IF;
 IF has_function_privilege('storvex_web05_runtime','public."marketplaceWeb05ClassifyOrderEvidence"(text,text)','EXECUTE') THEN RAISE EXCEPTION 'RUNTIME_CAN_EXECUTE_CLASSIFIER'; END IF;
 IF EXISTS (SELECT 1 FROM pg_catalog.pg_proc p CROSS JOIN LATERAL pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f',p.proowner))) acl WHERE p.oid='public."marketplaceWeb05ClassifyOrderEvidence"(text,text)'::regprocedure AND acl.grantee=0 AND acl.privilege_type='EXECUTE') THEN RAISE EXCEPTION 'PUBLIC_CAN_EXECUTE_CLASSIFIER'; END IF;
 IF NOT has_function_privilege('storvex_web05_runtime','public."marketplaceSellerFinancialSummaryByOrder"(text,text,text,text,text)','EXECUTE') THEN RAISE EXCEPTION 'EXISTING_READER_GRANT_LOST'; END IF;
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='storvex_web05_evidence_owner' AND (rolcanlogin OR rolbypassrls OR rolsuper OR rolinherit)) THEN RAISE EXCEPTION 'EVIDENCE_ROLE_UNSAFE'; END IF;
 IF public."marketplaceSellerFinancialSummaryByOrder"('invalid','invalid','invalid','invalid',repeat('0',64)) IS NOT NULL THEN RAISE EXCEPTION 'OWNER_AUTH_FAIL_OPEN'; END IF;
 IF public."marketplaceWeb05ClassifyOrderEvidence"('invalid!','invalid!') IS NOT NULL THEN RAISE EXCEPTION 'CLASSIFIER_BAD_IDS_ACCEPTED'; END IF;
 IF EXISTS(SELECT 1 FROM pg_proc WHERE oid='public."marketplaceSellerFinancialSummaryByOrder"(text,text,text,text,text)'::regprocedure AND NOT prosecdef) THEN RAISE EXCEPTION 'READER_LOST_SECURITY_DEFINER'; END IF;
 RAISE NOTICE 'PASS: internal classifier installed; NO public/runtime execution, protected OWNER reader kept fail closed';
END $v$;
