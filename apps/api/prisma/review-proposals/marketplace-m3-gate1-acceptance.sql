\set ON_ERROR_STOP on
\set QUIET 1

-- Authorized isolated-clone acceptance only. Invoke psql with exactly:
--   psql -X -d storvex_m3_accept_1794654862_22898 -f <this-file>
-- This script contains no \connect command and cannot switch databases.
SELECT current_database() = 'storvex_m3_accept_1794654862_22898' AS database_ok,
       current_user = 'postgres' AS administrator_ok
\gset
\if :database_ok
\else
  \echo 'REFUSED: exact isolated acceptance database required'
  \quit 3
\endif
\if :administrator_ok
\else
  \echo 'REFUSED: peer-authenticated postgres administrator required'
  \quit 4
\endif

DO $guard$
BEGIN
  IF to_regprocedure('public."marketplaceM3EnqueueAttemptVerification"(text,text)') IS NOT NULL OR
     to_regprocedure('public."marketplaceFinalizeVerifiedPaymentM3"(text,text)') IS NOT NULL OR
     to_regprocedure('public."marketplaceM3CompleteAttemptVerification"(text,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'M3_GATE1_PARTIAL_INSTALL_REQUIRES_REVIEW';
  END IF;
  IF to_regprocedure('public."marketplaceM3BindWebhookQueueCandidate"(text,bigint)') IS NULL OR
     to_regprocedure('public."marketplaceWeb05CompleteVerification"(text,text)') IS NULL OR
     to_regprocedure('public."marketplacePostVerifiedPaymentRealSchemaDraft"(text,text)') IS NULL OR
     to_regclass('public."MarketplaceWeb05VerificationTask"') IS NULL THEN
    RAISE EXCEPTION 'M3_GATE1_PREREQUISITES_MISSING';
  END IF;
  IF (SELECT count(*) FROM pg_roles WHERE rolname IN
       ('storvex_marketplace_ledger_owner','storvex_web05_queue_owner',
        'storvex_web05_queue_producer','storvex_marketplace_financial_executor'))<>4 OR
     EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN
       ('storvex_marketplace_ledger_owner','storvex_web05_queue_owner',
        'storvex_web05_queue_producer','storvex_marketplace_financial_executor')
       AND (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole)) THEN
    RAISE EXCEPTION 'M3_GATE1_ROLE_PRIVILEGE_INVALID';
  END IF;
END $guard$;

\ir ../migrations/20261114233000_marketplace_m3_financial_recovery_queue/migration.sql
\ir ../migrations/20261114234500_marketplace_m3_atomic_paid_finalization/migration.sql

DO $acceptance$
BEGIN
  IF current_database()<>'storvex_m3_accept_1794654862_22898' OR current_user<>'postgres' THEN
    RAISE EXCEPTION 'M3_GATE1_DATABASE_IDENTITY_CHANGED';
  END IF;
  IF to_regprocedure('public."marketplaceM3EnqueueAttemptVerification"(text,text)') IS NULL OR
     to_regprocedure('public."marketplaceFinalizeVerifiedPaymentM3"(text,text)') IS NULL OR
     to_regprocedure('public."marketplaceM3CompleteAttemptVerification"(text,text)') IS NULL THEN
    RAISE EXCEPTION 'M3_GATE1_FUNCTIONS_MISSING';
  END IF;
  IF has_function_privilege('storvex_user',
       'public."marketplaceM3EnqueueAttemptVerification"(text,text)','EXECUTE') OR
     has_function_privilege('storvex_user',
       'public."marketplaceFinalizeVerifiedPaymentM3"(text,text)','EXECUTE') OR
     has_function_privilege('storvex_user',
       'public."marketplaceM3CompleteAttemptVerification"(text,text)','EXECUTE') OR
     has_table_privilege('storvex_user','public."MarketplaceLedgerEvent"','INSERT') OR
     has_table_privilege('storvex_user','public."MarketplaceLedgerEntry"','INSERT') OR
     has_table_privilege('storvex_marketplace_financial_executor',
       'public."MarketplaceLedgerEvent"','INSERT') OR
     has_table_privilege('storvex_marketplace_financial_executor',
       'public."MarketplaceLedgerEntry"','INSERT') THEN
    RAISE EXCEPTION 'M3_GATE1_DIRECT_FINANCIAL_AUTHORITY_EXPOSED';
  END IF;
  IF NOT has_function_privilege('storvex_web05_queue_producer',
       'public."marketplaceM3EnqueueAttemptVerification"(text,text)','EXECUTE') OR
     NOT has_function_privilege('storvex_marketplace_financial_executor',
       'public."marketplaceFinalizeVerifiedPaymentM3"(text,text)','EXECUTE') THEN
    RAISE EXCEPTION 'M3_GATE1_RESTRICTED_EXECUTION_MISSING';
  END IF;
  IF (SELECT pg_get_userbyid(relowner)<>'storvex_marketplace_ledger_owner'
        OR NOT relrowsecurity OR NOT relforcerowsecurity
      FROM pg_class WHERE oid='public."MarketplaceLedgerEvent"'::regclass) OR
     (SELECT pg_get_userbyid(relowner)<>'storvex_marketplace_ledger_owner'
        OR NOT relrowsecurity OR NOT relforcerowsecurity
      FROM pg_class WHERE oid='public."MarketplaceLedgerEntry"'::regclass) THEN
    RAISE EXCEPTION 'M3_GATE1_LEDGER_OWNERSHIP_OR_RLS_INVALID';
  END IF;
  IF pg_get_userbyid((SELECT proowner FROM pg_proc
       WHERE oid='public."marketplaceWeb05CompleteVerification"(text,text)'::regprocedure))
       <> 'storvex_web05_queue_owner' THEN
    RAISE EXCEPTION 'M3_GATE1_WEB05_COMPLETION_OWNER_CHANGED';
  END IF;
END $acceptance$;

\echo 'PASS: M3 Gate 1 migrations committed on the exact isolated clone'
