-- STORVEX Marketplace commission approval proof gate.
--
-- REVIEW ONLY: not applied to any application database.
--
-- Prerequisites:
-- 1. Existing protected approval SQL is installed.
-- 2. pgcrypto is installed in public schema.
-- 3. storvex_marketplace_policy_owner exists.
--
-- No key is provisioned in this file.
-- No EXECUTE permission is granted to an application role.
--
-- CRITICAL:
-- The original three-argument approval function must
-- remain inaccessible to the executor role.
--
-- The proof issuer must be independently trusted.
-- Database executor credentials must not expose its key.

CREATE TABLE public."MarketplaceCommissionApprovalProofKey" (
  "id" integer PRIMARY KEY CHECK ("id" = 1),
  "keyBytes" bytea NOT NULL
    CHECK (octet_length("keyBytes") >= 32),
  "createdAt" timestamptz NOT NULL
    DEFAULT clock_timestamp()
);

ALTER TABLE public."MarketplaceCommissionApprovalProofKey"
  OWNER TO storvex_marketplace_policy_owner;

REVOKE ALL
ON public."MarketplaceCommissionApprovalProofKey"
FROM PUBLIC;

ALTER TABLE public."MarketplaceCommissionApprovalProofKey"
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."MarketplaceCommissionApprovalProofKey"
  FORCE ROW LEVEL SECURITY;

CREATE POLICY
  "MarketplaceCommissionApprovalProofKey_protected"
ON public."MarketplaceCommissionApprovalProofKey"
FOR ALL
TO storvex_marketplace_policy_owner
USING (true)
WITH CHECK (true);


CREATE TABLE public."MarketplaceCommissionApprovalProofNonce" (
  "nonce" text PRIMARY KEY,
  "policyId" text NOT NULL,
  "actorId" text NOT NULL,
  "expiresAt" bigint NOT NULL,
  "consumedAt" timestamptz NOT NULL
    DEFAULT clock_timestamp()
);

ALTER TABLE public."MarketplaceCommissionApprovalProofNonce"
  OWNER TO storvex_marketplace_policy_owner;

REVOKE ALL
ON public."MarketplaceCommissionApprovalProofNonce"
FROM PUBLIC;

ALTER TABLE public."MarketplaceCommissionApprovalProofNonce"
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."MarketplaceCommissionApprovalProofNonce"
  FORCE ROW LEVEL SECURITY;

CREATE POLICY
  "MarketplaceCommissionApprovalProofNonce_protected"
ON public."MarketplaceCommissionApprovalProofNonce"
FOR ALL
TO storvex_marketplace_policy_owner
USING (true)
WITH CHECK (true);


-- Immutable replay evidence: ordinary UPDATE and DELETE
-- are forbidden, including for the protected function owner.
CREATE FUNCTION
  public."marketplaceApprovalProofNonceImmutable"()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Approval proof nonce is immutable'
    USING ERRCODE = '23514';
END;
$$;

ALTER FUNCTION
  public."marketplaceApprovalProofNonceImmutable"()
OWNER TO storvex_marketplace_policy_owner;

REVOKE ALL ON FUNCTION
  public."marketplaceApprovalProofNonceImmutable"()
FROM PUBLIC;

CREATE TRIGGER
  "marketplaceApprovalProofNonceImmutableTrigger"
BEFORE UPDATE OR DELETE
ON public."MarketplaceCommissionApprovalProofNonce"
FOR EACH ROW
EXECUTE FUNCTION
  public."marketplaceApprovalProofNonceImmutable"();


-- All six signed fields are verified against the exact
-- STORVEX_APPROVAL_V1 canonical payload from Node.js.
--
-- The existing protected approval function performs the
-- independent active-Platform-Owner row lock, policy lock,
-- approval update and immutable audit insertion.
--
-- A failure at any stage aborts the transaction, including
-- the nonce insertion made below.

CREATE FUNCTION
  public."marketplaceApproveCommissionPolicyWithProof"(
    p_policy_id text,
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
  v_result text;
BEGIN
  IF p_policy_id IS NULL
     OR p_policy_id !~ '^[A-Za-z0-9_-]{1,128}$'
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
    RAISE EXCEPTION 'Invalid commission approval proof'
      USING ERRCODE = '22023';
  END IF;

  v_now := floor(extract(
    epoch FROM clock_timestamp()
  ))::bigint;

  IF p_expires_at <= v_now
     OR p_expires_at > v_now + 120
  THEN
    RAISE EXCEPTION 'Commission approval proof expired'
      USING ERRCODE = '42501';
  END IF;

  -- A canonical UTC timestamp with millisecond precision,
  -- matching Node.js Date.toISOString().
  v_payload := array_to_string(
    ARRAY[
      'STORVEX_APPROVAL_V1',
      p_platform_user_id,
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
    RAISE EXCEPTION 'Approval proof key unavailable'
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
    RAISE EXCEPTION 'Approval proof signature denied'
      USING ERRCODE = '42501';
  END IF;

  -- Unique primary key prevents both sequential and
  -- concurrent reuse of the same signed authorization.
  INSERT INTO public."MarketplaceCommissionApprovalProofNonce" (
    "nonce", "policyId", "actorId", "expiresAt"
  )
  VALUES (
    p_nonce,
    p_policy_id,
    p_platform_user_id,
    p_expires_at
  );

  -- Retain the existing authority, concurrency and audit
  -- protections. The old function must NOT receive EXECUTE
  -- privileges for the executor role.
  v_result :=
    public."marketplaceApproveCommissionPolicy"(
      p_policy_id,
      p_platform_user_id,
      p_effective_from
    );

  RETURN v_result;
END;
$$;

ALTER FUNCTION
  public."marketplaceApproveCommissionPolicyWithProof"(
    text, text, timestamp(3), text, bigint, text
  )
OWNER TO storvex_marketplace_policy_owner;

REVOKE ALL ON FUNCTION
  public."marketplaceApproveCommissionPolicyWithProof"(
    text, text, timestamp(3), text, bigint, text
  )
FROM PUBLIC;

-- NO EXECUTE GRANT IN THIS DRAFT.
-- NO PRODUCTION KEY OR CREDENTIALS IN THIS DRAFT.
