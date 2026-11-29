-- STORVEX Marketplace Payments & Commissions
-- M2: restricted TEST payment finalization
--
-- No payment execution, settlement, payout or
-- financial activation occurs in this migration.
--
-- Apply only after isolated PostgreSQL acceptance.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '45s';

DO $preflight$
BEGIN
  -- This migration changes privileges and RLS policy on postgres-owned
  -- custody objects. It must use the repository's peer-authenticated local
  -- administrator path, never the ordinary application login.
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'SVX_M2_DATABASE_ADMIN_REQUIRED';
  END IF;

  IF current_database() !~ '^storvex_(m2_|m3_accept_)' THEN
    RAISE EXCEPTION 'SVX_M2_ISOLATED_ACCEPTANCE_DB_REQUIRED';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname =
      'storvex_marketplace_financial_executor'
      AND rolcanlogin
      AND NOT rolsuper
      AND NOT rolbypassrls
      AND NOT rolcreatedb
      AND NOT rolcreaterole
  ) THEN
    RAISE EXCEPTION 'SVX_M2_EXECUTOR_NOT_APPROVED';
  END IF;

  IF NOT (
    SELECT relforcerowsecurity
    FROM pg_class
    WHERE oid =
      'public."MarketplaceVerifiedTransaction"'::regclass
  ) THEN
    RAISE EXCEPTION 'SVX_M2_FORCED_RLS_REQUIRED';
  END IF;

  IF has_table_privilege(
    'storvex_marketplace_financial_executor',
    'public."MarketplaceLedgerEvent"',
    'INSERT'
  ) OR has_table_privilege(
    'storvex_marketplace_financial_executor',
    'public."MarketplaceLedgerEntry"',
    'INSERT'
  ) THEN
    RAISE EXCEPTION 'SVX_M2_DIRECT_LEDGER_ACCESS_DENIED';
  END IF;
END
$preflight$;

GRANT USAGE ON SCHEMA public
TO storvex_marketplace_financial_executor;

GRANT SELECT ON
  public."MarketplacePaymentIntent",
  public."MarketplacePaymentAttempt",
  public."MarketplaceVerifiedTransaction",
  public."MarketplaceWeb05SellerFeePolicy",
  public."MarketplaceWeb05PaymentReceiptCustody"
TO storvex_marketplace_financial_executor;

GRANT INSERT ON
  public."MarketplaceVerifiedTransaction"
TO storvex_marketplace_financial_executor;

GRANT UPDATE (
  "status",
  "providerTransactionId",
  "verifiedAt"
) ON public."MarketplacePaymentAttempt"
TO storvex_marketplace_financial_executor;

-- Prevent the executor from rewriting an already
-- verified payment attempt or changing unrelated
-- payment-attempt columns.

CREATE FUNCTION public."svxM2RestrictedAttemptGuard"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $guard$
BEGIN
  IF current_user =
    'storvex_marketplace_financial_executor'
  THEN
    IF OLD."status" <> 'PENDING'
       OR NEW."status" <> 'VERIFIED'
       OR OLD."provider" <> 'FLUTTERWAVE'
       OR NEW."provider" <> 'FLUTTERWAVE'
       OR NEW."providerTransactionId" IS NULL
       OR NEW."verifiedAt" IS NULL
       OR NEW."id" IS DISTINCT FROM OLD."id"
       OR NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
       OR NEW."intentId" IS DISTINCT FROM OLD."intentId"
       OR NEW."amount" IS DISTINCT FROM OLD."amount"
       OR NEW."currency" IS DISTINCT FROM OLD."currency"
       OR NEW."checkoutReference"
          IS DISTINCT FROM OLD."checkoutReference"
    THEN
      RAISE EXCEPTION
        'SVX_M2_ATTEMPT_TRANSITION_DENIED'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END
$guard$;

CREATE TRIGGER "svxM2RestrictedAttemptGuardTrigger"
BEFORE UPDATE ON public."MarketplacePaymentAttempt"
FOR EACH ROW
EXECUTE FUNCTION public."svxM2RestrictedAttemptGuard"();

-- UPDATE visibility must include VERIFIED because
-- PostgreSQL's verified-payment consistency trigger
-- locks the transitioned attempt using FOR SHARE.
-- The trigger above prevents a second modification.

CREATE POLICY svx_m2_verified_attempt_transition
ON public."MarketplacePaymentAttempt"
FOR UPDATE
TO storvex_marketplace_financial_executor
USING (
  "provider" = 'FLUTTERWAVE'
  AND "status" IN ('PENDING','VERIFIED')
)
WITH CHECK (
  "status" = 'VERIFIED'
  AND "providerTransactionId" IS NOT NULL
  AND "verifiedAt" IS NOT NULL
);

CREATE POLICY svx_m2_executor_verified_read
ON public."MarketplaceVerifiedTransaction"
FOR SELECT
TO storvex_marketplace_financial_executor
USING (true);

CREATE POLICY svx_m2_executor_verified_insert
ON public."MarketplaceVerifiedTransaction"
FOR INSERT
TO storvex_marketplace_financial_executor
WITH CHECK (
  "provider" = 'FLUTTERWAVE'
  AND "currency" = 'RWF'
  AND "commissionSnapshot"->>'rateBps' = '300'
  AND "evidence"::jsonb->>'evidenceSource'
      = 'FLUTTERWAVE_V3_AUTHENTICATED_GET'
  AND "evidence"::jsonb->>'feeBearer' = 'SELLER'
);

CREATE POLICY svx_m2_executor_intent_read
ON public."MarketplacePaymentIntent"
FOR SELECT
TO storvex_marketplace_financial_executor
USING (true);

CREATE POLICY svx_m2_executor_attempt_read
ON public."MarketplacePaymentAttempt"
FOR SELECT
TO storvex_marketplace_financial_executor
USING (true);

CREATE POLICY svx_m2_executor_fee_read
ON public."MarketplaceWeb05SellerFeePolicy"
FOR SELECT
TO storvex_marketplace_financial_executor
USING (true);

CREATE POLICY svx_m2_executor_custody_read
ON public."MarketplaceWeb05PaymentReceiptCustody"
FOR SELECT
TO storvex_marketplace_financial_executor
USING (true);

GRANT EXECUTE ON FUNCTION
  public."marketplaceWeb05CaptureEvidence"(
    text,text,text,text,text,text,
    bigint,text,timestamptz
  ),
  public."marketplacePostVerifiedPaymentRealSchemaDraft"(
    text,text
  )
TO storvex_marketplace_financial_executor;

-- Verify that the dedicated executor cannot bypass
-- BE08 by inserting ledger records directly.

DO $acceptance$
BEGIN
  IF has_table_privilege(
    'storvex_marketplace_financial_executor',
    'public."MarketplaceLedgerEvent"',
    'INSERT'
  ) OR has_table_privilege(
    'storvex_marketplace_financial_executor',
    'public."MarketplaceLedgerEntry"',
    'INSERT'
  ) THEN
    RAISE EXCEPTION
      'SVX_M2_DIRECT_LEDGER_WRITE_EXPOSED';
  END IF;

  IF NOT has_function_privilege(
    'storvex_marketplace_financial_executor',
    'public."marketplacePostVerifiedPaymentRealSchemaDraft"(text,text)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION
      'SVX_M2_RESTRICTED_POSTER_NOT_EXECUTABLE';
  END IF;
END
$acceptance$;

COMMIT;
