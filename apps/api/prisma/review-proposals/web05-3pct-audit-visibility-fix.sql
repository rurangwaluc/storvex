BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $verify$
BEGIN
  IF current_database() <> 'storvex_local' THEN
    RAISE EXCEPTION 'WRONG_DATABASE';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'storvex_marketplace_policy_owner'
      AND NOT rolcanlogin
      AND NOT rolsuper
      AND NOT rolbypassrls
  ) THEN
    RAISE EXCEPTION 'POLICY_OWNER_ROLE_UNSAFE';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_class
    WHERE oid =
      'public."MarketplaceWeb05PolicyApprovalAudit"'::regclass
      AND relrowsecurity
  ) THEN
    RAISE EXCEPTION 'AUDIT_RLS_NOT_ENABLED';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public."MarketplaceWeb05PolicyApprovalAudit"
    WHERE "policyId" =
      '6563e579-dc34-48cf-af60-3f1b3b1baf70'
      AND "tenantId" =
      '27f6b58b-6b89-4aa4-a68e-fa7b21bec8de'
      AND "rateBps" = 500
  ) THEN
    RAISE EXCEPTION 'HISTORICAL_AUDIT_ACTUALLY_MISSING';
  END IF;
END
$verify$;

GRANT SELECT
ON public."MarketplaceWeb05PolicyApprovalAudit"
TO storvex_marketplace_policy_owner;

DO $policy$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'MarketplaceWeb05PolicyApprovalAudit'
      AND policyname = 'web05_3pct_owner_audit_read'
  ) THEN
    CREATE POLICY web05_3pct_owner_audit_read
    ON public."MarketplaceWeb05PolicyApprovalAudit"
    FOR SELECT
    TO storvex_marketplace_policy_owner
    USING (
      "tenantId" =
        '27f6b58b-6b89-4aa4-a68e-fa7b21bec8de'
      AND "policyId" IN (
        '6563e579-dc34-48cf-af60-3f1b3b1baf70',
        'svx_rw_3pct_gizmocean_v2'
      )
    );
  END IF;
END
$policy$;

SET LOCAL ROLE storvex_marketplace_policy_owner;

DO $test$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public."MarketplaceWeb05PolicyApprovalAudit"
    WHERE "policyId" =
      '6563e579-dc34-48cf-af60-3f1b3b1baf70'
      AND "rateBps" = 500
  ) THEN
    RAISE EXCEPTION 'RESTRICTED_ROLE_CANNOT_READ_V1_AUDIT';
  END IF;

  RAISE NOTICE 'PASS: Historical audit visible to restricted role';
END
$test$;

RESET ROLE;

COMMIT;
