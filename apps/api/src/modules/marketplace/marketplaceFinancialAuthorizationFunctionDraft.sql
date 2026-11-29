-- STORVEX / STEP 351Z-N-BY
-- DESIGN PROPOSAL ONLY. NEVER APPLY DIRECTLY.
--
-- No financial authorization, account modification,
-- Flutterwave operation, payout, or split is enabled.
--
-- NOT PRODUCTION READY:
-- 1. The caller must be a trusted authenticated API process.
-- 2. An arbitrary token hash is not proof of caller identity.
-- 3. The eventual function owner needs narrowly scoped grants
--    and compatible RLS policies on all four source tables.
-- 4. Revocation and financial write transactions must be tested.
-- 5. A returned review result is NOT permission to write.
-- 6. The final design must avoid exposing session hashes.
-- 7. No application EXECUTE permission is granted here.
--
-- This file is deliberately separate from Prisma migrations.

BEGIN;

CREATE FUNCTION public."marketplaceFinancialAuthReviewDraft"(
  p_account_id text,
  p_membership_id text,
  p_tenant_id text,
  p_session_token_hash text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  verified_record record;
BEGIN
  IF p_account_id IS NULL
     OR p_account_id !~ '^[A-Za-z0-9_-]{1,128}$'
     OR p_membership_id IS NULL
     OR p_membership_id !~ '^[A-Za-z0-9_-]{1,128}$'
     OR p_tenant_id IS NULL
     OR p_tenant_id !~ '^[A-Za-z0-9_-]{1,128}$'
     OR p_session_token_hash IS NULL
     OR p_session_token_hash !~ '^[a-f0-9]{64}$'
  THEN
    RAISE EXCEPTION 'FINANCIAL_AUTH_REVIEW_DENIED'
      USING ERRCODE = '42501';
  END IF;

  SELECT
    a.id AS account_id,
    a.status AS account_status,
    a."emailVerifiedAt" AS email_verified_at,
    s.id AS session_id,
    s."isRevoked" AS session_revoked,
    s."expiresAt" AS session_expires_at,
    m.id AS membership_id,
    m.role::text AS membership_role,
    m.status::text AS membership_status,
    t.id AS tenant_id,
    t.status::text AS tenant_status
  INTO verified_record
  FROM public."StorvexAccount" a
  JOIN public."StorvexAccountSession" s
    ON s."accountId" = a.id
  JOIN public."StorvexBusinessMembership" m
    ON m."accountId" = a.id
  JOIN public."Tenant" t
    ON t.id = m."tenantId"
  WHERE a.id = p_account_id
    AND s."tokenId" = p_session_token_hash
    AND m.id = p_membership_id
    AND m."tenantId" = p_tenant_id
  FOR UPDATE OF a, s, m, t;

  IF NOT FOUND
     OR verified_record.account_status IS DISTINCT FROM 'ACTIVE'
     OR verified_record.email_verified_at IS NULL
     OR verified_record.session_revoked IS DISTINCT FROM false
     OR verified_record.session_expires_at IS NULL
     OR verified_record.session_expires_at <= clock_timestamp()
     OR verified_record.membership_role IS DISTINCT FROM 'OWNER'
     OR verified_record.membership_status IS DISTINCT FROM 'ACTIVE'
     OR verified_record.tenant_status IS DISTINCT FROM 'ACTIVE'
  THEN
    RAISE EXCEPTION 'FINANCIAL_AUTH_REVIEW_DENIED'
      USING ERRCODE = '42501';
  END IF;

  -- Never return a session hash, financial permission,
  -- or an authorization token usable in another transaction.
  RETURN 'REVIEW_ONLY';
END;
$function$;

-- SQL function default EXECUTE privileges include PUBLIC.
-- No application role is granted EXECUTE in this proposal.
REVOKE ALL ON FUNCTION
  public."marketplaceFinancialAuthReviewDraft"(
    text, text, text, text
  )
FROM PUBLIC;

-- Deliberately no GRANT EXECUTE.
-- No ALTER OWNER until ownership/grants/RLS are reviewed.
-- DO NOT APPLY THIS FILE TO ANY DATABASE.
ROLLBACK;
