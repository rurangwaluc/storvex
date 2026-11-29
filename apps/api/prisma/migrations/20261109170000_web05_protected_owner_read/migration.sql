-- WEB-05 financial OWNER reader: access control only, no monetary release.
-- Executed only on storvex_local after operator chooses to run installer.
DO $pre$
BEGIN
  IF current_database() <> 'storvex_local' THEN RAISE EXCEPTION 'WEB05_WRONG_DATABASE'; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('storvex_web05_function_owner', 'storvex_web05_runtime')) THEN
    RAISE EXCEPTION 'WEB05_READER_ROLE_ALREADY_EXISTS'; END IF;
  IF to_regprocedure('public."marketplaceSellerFinancialSummaryByOrder"(text,text,text,text,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'WEB05_READER_ALREADY_EXISTS'; END IF;
END $pre$;
CREATE ROLE storvex_web05_function_owner NOLOGIN NOINHERIT;
CREATE ROLE storvex_web05_runtime NOLOGIN NOINHERIT;
GRANT USAGE ON SCHEMA public TO storvex_web05_function_owner,storvex_web05_runtime;
GRANT SELECT ON public."StorvexAccount",public."StorvexAccountSession",public."StorvexBusinessMembership",public."Tenant",public."MarketplaceRequest" TO storvex_web05_function_owner;
-- FOR UPDATE on identity rows needs narrowly scoped UPDATE(column) privilege.
GRANT UPDATE(id) ON public."StorvexAccount",public."StorvexAccountSession",public."StorvexBusinessMembership",public."Tenant" TO storvex_web05_function_owner;
-- STORVEX WEB-05 / REVIEW ONLY / local disposable or rollback-only validation.
-- NOT a production migration. Does NOT attest to verified financial balances.
-- Runtime access requires separate owner/grants review; no PUBLIC execution.
-- The return type matches marketplaceWeb05ProtectedRead.js (jsonb evidence),
-- and deliberately fails closed until a separately tested verification contract exists.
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
  RETURN jsonb_build_object(
    'tenantId', p_tenant,
    'currency', v_request.currency,
    'paymentVerified', false,
    'ledgerBalanced', false,
    'ledgerPosted', false,
    'accountRegistryVerified', false,
    'settlementReconciled', false
  );
EXCEPTION WHEN OTHERS THEN
  -- No exception detail or protected financial data escapes.
  RETURN NULL;
END;
$web05_financial_read$;
REVOKE ALL ON FUNCTION public."marketplaceSellerFinancialSummaryByOrder"(text,text,text,text,text) FROM PUBLIC;
-- DO NOT issue runtime EXECUTE grants until separate restricted-role review.

ALTER FUNCTION public."marketplaceSellerFinancialSummaryByOrder"(text,text,text,text,text) OWNER TO storvex_web05_function_owner;
REVOKE ALL ON FUNCTION public."marketplaceSellerFinancialSummaryByOrder"(text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public."marketplaceSellerFinancialSummaryByOrder"(text,text,text,text,text) TO storvex_web05_runtime;
DO $verify$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='storvex_web05_runtime' AND NOT rolcanlogin AND NOT rolbypassrls AND NOT rolsuper) THEN RAISE EXCEPTION 'ROLE_UNSAFE'; END IF;
  IF has_table_privilege('storvex_web05_runtime','public."MarketplaceLedgerEvent"','SELECT') OR
     has_table_privilege('storvex_web05_runtime','public."MarketplaceSettlement"','SELECT') OR
     has_table_privilege('storvex_web05_runtime','public."StorvexAccountSession"','SELECT') OR
     has_table_privilege('storvex_web05_runtime','public."MarketplaceWeb05PaymentReceiptCustody"','SELECT') THEN
    RAISE EXCEPTION 'RUNTIME_EXCESSIVE_PRIVILEGES'; END IF;
  IF NOT has_function_privilege('storvex_web05_runtime','public."marketplaceSellerFinancialSummaryByOrder"(text,text,text,text,text)','EXECUTE') THEN RAISE EXCEPTION 'RUNTIME_NO_EXECUTE'; END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc p
    CROSS JOIN LATERAL pg_catalog.aclexplode(
      coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) acl
    WHERE p.oid='public."marketplaceSellerFinancialSummaryByOrder"(text,text,text,text,text)'::pg_catalog.regprocedure
      AND acl.grantee=0 AND acl.privilege_type='EXECUTE'
  ) THEN RAISE EXCEPTION 'PUBLIC_EXECUTE_EXPOSED'; END IF;
  IF public."marketplaceSellerFinancialSummaryByOrder"('bad','bad','bad','bad',repeat('0',64)) IS NOT NULL THEN RAISE EXCEPTION 'AUTH_FAIL_OPEN'; END IF;
  RAISE NOTICE 'PASS: NOLOGIN runtime, function-only access, no PUBLIC execute, bad owner rejected';
END $verify$;
