-- STORVEX / Marketplace Payments / Phase 04
-- Restricted ledger executor.
--
-- REVIEW ONLY until complete evidence-to-ledger
-- transaction acceptance.
--
-- Password intentionally absent.
-- Never use the ordinary application database role.
-- Never expose this identity to public HTTP requests.

BEGIN;

DO $create$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname='storvex_marketplace_financial_executor'
  ) THEN
    RAISE EXCEPTION
      'SVX_FINANCIAL_EXECUTOR_ALREADY_EXISTS';
  END IF;
END
$create$;

CREATE ROLE storvex_marketplace_financial_executor
  LOGIN
  INHERIT
  NOSUPERUSER
  NOCREATEDB
  NOCREATEROLE
  NOREPLICATION
  NOBYPASSRLS
  PASSWORD NULL;

GRANT USAGE ON SCHEMA public
  TO storvex_marketplace_financial_executor;

GRANT EXECUTE ON FUNCTION
  public."marketplacePostVerifiedPaymentRealSchemaDraft"(text,text)
  TO storvex_marketplace_financial_executor;

DO $verify$
DECLARE
  fn regprocedure :=
    'public."marketplacePostVerifiedPaymentRealSchemaDraft"(text,text)'::regprocedure;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_roles
    WHERE rolname='storvex_marketplace_financial_executor'
      AND rolcanlogin
      AND NOT rolsuper
      AND NOT rolbypassrls
      AND NOT rolcreatedb
      AND NOT rolcreaterole
      AND NOT rolreplication
  ) THEN
    RAISE EXCEPTION 'SVX_RESTRICTED_ROLE_INVALID';
  END IF;

  IF NOT has_function_privilege(
    'storvex_marketplace_financial_executor',
    fn,'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'SVX_POSTING_EXECUTE_MISSING';
  END IF;

  IF has_table_privilege(
    'storvex_marketplace_financial_executor',
    'public."MarketplaceLedgerEvent"',
    'INSERT,UPDATE,DELETE'
  ) OR has_table_privilege(
    'storvex_marketplace_financial_executor',
    'public."MarketplaceLedgerEntry"',
    'INSERT,UPDATE,DELETE'
  ) THEN
    RAISE EXCEPTION 'SVX_DIRECT_LEDGER_ACCESS_DENIED';
  END IF;

  RAISE NOTICE 'PASS: Restricted posting role accepted';
  RAISE NOTICE 'PASS: No direct ledger mutations';
END
$verify$;

COMMIT;
