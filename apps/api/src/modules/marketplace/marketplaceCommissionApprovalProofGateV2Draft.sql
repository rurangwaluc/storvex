-- STORVEX Marketplace tenant-bound commission approval.
--
-- REVIEW ONLY. NOT A DATABASE MIGRATION.
--
-- Prerequisites:
--   Marketplace commission policy migration
--   Protected three-argument approval function
--   V1 proof key and nonce tables
--   pgcrypto installed in public schema
--   storvex_marketplace_policy_owner role
--
-- This function does not enable payment operations.
-- Do not grant EXECUTE to the ordinary application role.
-- The V1 executor must never gain access to the
-- original three-argument approval function.

CREATE FUNCTION
  public."marketplaceApproveCommissionPolicyWithProofV2"(
    p_policy_id text,
    p_tenant_id text,
    p_platform_user_id text,
    p_effective_from timestamp(3),
    p_nonce text,
    p_expires_at bigint,
    p_signature text
  )
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_key bytea;
  v_payload text;
  v_expected text;
  v_now bigint;
  v_policy_id text;
  v_result text;
BEGIN
  IF p_policy_id IS NULL
     OR p_policy_id !~ '^[A-Za-z0-9_-]{1,128}$'
     OR p_tenant_id IS NULL
     OR p_tenant_id !~ '^[A-Za-z0-9_-]{1,128}$'
     OR p_platform_user_id IS NULL
     OR p_platform_user_id !~ '^[A-Za-z0-9_-]{1,128}$'
     OR p_effective_from IS NULL
     OR p_nonce IS NULL
     OR p_nonce !~
       '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR p_expires_at IS NULL
     OR p_signature IS NULL
     OR p_signature !~ '^[0-9a-f]{64}$'
  THEN
    RAISE EXCEPTION 'Invalid tenant-bound approval proof'
      USING ERRCODE = '22023';
  END IF;

  v_now := floor(extract(
    epoch FROM clock_timestamp()
  ))::bigint;

  IF p_expires_at <= v_now
     OR p_expires_at > v_now + 120
  THEN
    RAISE EXCEPTION 'Tenant-bound approval proof expired'
      USING ERRCODE = '42501';
  END IF;

  -- Exact seven-line canonical payload from
  -- marketplaceCommissionApprovalProofV2.js.
  v_payload := array_to_string(
    ARRAY[
      'STORVEX_APPROVAL_V2',
      p_platform_user_id,
      p_tenant_id,
      p_policy_id,
      to_char(
        p_effective_from,
        'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
      ),
      p_nonce,
      p_expires_at::text
    ],
    chr(10)
  );

  SELECT k."keyBytes" INTO v_key
  FROM public."MarketplaceCommissionApprovalProofKey" k
  WHERE k."id" = 1;

  IF v_key IS NULL THEN
    RAISE EXCEPTION 'Approval verification key unavailable'
      USING ERRCODE = '42501';
  END IF;

  v_expected := encode(
    public.hmac(
      convert_to(v_payload, 'UTF8'),
      v_key,
      'sha256'
    ),
    'hex'
  );

  IF v_expected IS DISTINCT FROM p_signature THEN
    RAISE EXCEPTION 'Tenant-bound signature denied'
      USING ERRCODE = '42501';
  END IF;

  -- Lock the exact policy while independently checking
  -- the tenant supplied in the signed authorization.
  SELECT p."id" INTO v_policy_id
  FROM public."MarketplaceCommissionPolicy" p
  WHERE p."id" = p_policy_id
    AND p."tenantId" = p_tenant_id
    AND p."status" = 'DRAFT'
  FOR UPDATE OF p;

  IF v_policy_id IS NULL THEN
    RAISE EXCEPTION 'Tenant policy draft unavailable'
      USING ERRCODE = '42501';
  END IF;

  -- The primary key prevents nonce reuse.
  -- A failure later in this transaction also rolls back
  -- the nonce insertion.
  INSERT INTO public."MarketplaceCommissionApprovalProofNonce" (
    "nonce", "policyId", "actorId", "expiresAt"
  )
  VALUES (
    p_nonce, p_policy_id, p_platform_user_id, p_expires_at
  );

  -- Reuse the protected owner-lock, approval and immutable
  -- audit logic. No direct executor access is granted.
  v_result := public."marketplaceApproveCommissionPolicy"(
    p_policy_id,
    p_platform_user_id,
    p_effective_from
  );

  IF v_result IS DISTINCT FROM v_policy_id THEN
    RAISE EXCEPTION 'Protected approval result invalid'
      USING ERRCODE = '23514';
  END IF;

  RETURN v_result;
END;
$$;

ALTER FUNCTION
  public."marketplaceApproveCommissionPolicyWithProofV2"(
    text, text, text, timestamp(3), text, bigint, text
  )
OWNER TO storvex_marketplace_policy_owner;

REVOKE ALL ON FUNCTION
  public."marketplaceApproveCommissionPolicyWithProofV2"(
    text, text, text, timestamp(3), text, bigint, text
  )
FROM PUBLIC;

-- No EXECUTE GRANT.
-- No signing key inserted.
-- No application route enabled.
