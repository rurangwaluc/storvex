-- STORVEX WEB05: dormant proof-bound commission approval. LOCAL DEVELOPMENT ONLY.
-- No EXECUTE grants, no signing keys, no actual approval, no live finance.
-- Applies only on storvex_local and only after controlled commission foundation.
DO $pre$
BEGIN
  IF current_database() <> 'storvex_local' THEN RAISE EXCEPTION 'WEB05_LOCAL_ONLY'; END IF;
  IF to_regprocedure('public."marketplaceWeb05ApproveCommissionPolicy"(text,text)') IS NULL THEN
    RAISE EXCEPTION 'WEB05_PROTECTED_APPROVER_MISSING';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='storvex_marketplace_policy_owner' AND (rolcanlogin OR rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'WEB05_POLICY_OWNER_UNSAFE';
  END IF;
  IF to_regclass('public."MarketplaceWeb05ApprovalProofKey"') IS NOT NULL OR
     to_regclass('public."MarketplaceWeb05ApprovalProofNonce"') IS NOT NULL OR
     to_regprocedure('public."marketplaceWeb05ApproveWithProof"(text,text,text,text,bigint,text)') IS NOT NULL THEN
     RAISE EXCEPTION 'WEB05_PROOF_BOUNDARY_ALREADY_PRESENT';
  END IF;
END $pre$;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;
DO $crypto$
BEGIN
 IF to_regprocedure('public.hmac(bytea,bytea,text)') IS NULL THEN
   RAISE EXCEPTION 'WEB05_PGCRYPTO_PUBLIC_HMAC_REQUIRED';
 END IF;
END $crypto$;
CREATE TABLE public."MarketplaceWeb05ApprovalProofKey" (
  id integer PRIMARY KEY CHECK (id = 1),
  "secretBytes" bytea NOT NULL CHECK (octet_length("secretBytes") >= 32),
  "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public."MarketplaceWeb05ApprovalProofKey" OWNER TO storvex_marketplace_policy_owner;
REVOKE ALL ON public."MarketplaceWeb05ApprovalProofKey" FROM PUBLIC;
ALTER TABLE public."MarketplaceWeb05ApprovalProofKey" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceWeb05ApprovalProofKey" FORCE ROW LEVEL SECURITY;
CREATE POLICY web05_proof_key_owner ON public."MarketplaceWeb05ApprovalProofKey"
  FOR SELECT TO storvex_marketplace_policy_owner USING (true);
CREATE TABLE public."MarketplaceWeb05ApprovalProofNonce" (
  nonce uuid PRIMARY KEY,
  "policyId" text NOT NULL,
  "tenantId" text NOT NULL,
  "actorId" text NOT NULL,
  "expiresAt" bigint NOT NULL,
  "consumedAt" timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public."MarketplaceWeb05ApprovalProofNonce" OWNER TO storvex_marketplace_policy_owner;
REVOKE ALL ON public."MarketplaceWeb05ApprovalProofNonce" FROM PUBLIC;
ALTER TABLE public."MarketplaceWeb05ApprovalProofNonce" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceWeb05ApprovalProofNonce" FORCE ROW LEVEL SECURITY;
CREATE POLICY web05_proof_nonce_insert ON public."MarketplaceWeb05ApprovalProofNonce"
  FOR INSERT TO storvex_marketplace_policy_owner WITH CHECK (true);
CREATE OR REPLACE FUNCTION public."marketplaceWeb05ProofNonceImmutable"() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'pg_catalog','pg_temp' AS $immutable$
BEGIN RAISE EXCEPTION 'WEB05_APPROVAL_PROOF_REPLAY_EVIDENCE_IMMUTABLE' USING ERRCODE='23514'; END
$immutable$;
REVOKE ALL ON FUNCTION public."marketplaceWeb05ProofNonceImmutable"() FROM PUBLIC;
CREATE TRIGGER web05_proof_nonce_immutable BEFORE UPDATE OR DELETE
ON public."MarketplaceWeb05ApprovalProofNonce" FOR EACH ROW
EXECUTE FUNCTION public."marketplaceWeb05ProofNonceImmutable"();
CREATE FUNCTION public."marketplaceWeb05ApproveWithProof"(
  p_policy_id text, p_tenant_id text, p_actor_id text,
  p_nonce text, p_expires_at bigint, p_signature text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','pg_temp' AS $proof$
DECLARE v_key bytea; v_digest text; v_payload text; v_now bigint; v_result text;
BEGIN
  IF current_database() <> 'storvex_local' THEN RAISE EXCEPTION 'WEB05_LOCAL_ONLY'; END IF;
  IF p_policy_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    OR p_tenant_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    OR p_actor_id !~ '^[A-Za-z0-9_-]{1,128}$'
    OR p_nonce !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    OR p_signature !~ '^[0-9a-f]{64}$' OR p_expires_at IS NULL
  THEN RAISE EXCEPTION 'WEB05_PROOF_INVALID' USING ERRCODE='42501'; END IF;
  v_now := floor(extract(epoch FROM clock_timestamp()))::bigint;
  IF p_expires_at <= v_now OR p_expires_at > v_now + 120 THEN
    RAISE EXCEPTION 'WEB05_PROOF_EXPIRED' USING ERRCODE='42501';
  END IF;
  SELECT "secretBytes" INTO v_key FROM public."MarketplaceWeb05ApprovalProofKey" WHERE id=1;
  IF v_key IS NULL THEN RAISE EXCEPTION 'WEB05_PROOF_KEY_MISSING' USING ERRCODE='42501'; END IF;
  v_payload := array_to_string(ARRAY['STORVEX_WEB05_APPROVAL_V1',p_actor_id,p_tenant_id,p_policy_id,p_nonce,p_expires_at::text], chr(10));
  v_digest := encode(public.hmac(convert_to(v_payload,'UTF8'),v_key,'sha256'),'hex');
  IF v_digest IS DISTINCT FROM p_signature THEN RAISE EXCEPTION 'WEB05_PROOF_SIGNATURE_INVALID' USING ERRCODE='42501'; END IF;
  -- No caller-supplied tenant is trusted: independently match the locked policy.
  PERFORM 1 FROM public."MarketplaceCommissionPolicy"
    WHERE id=p_policy_id AND "tenantId"=p_tenant_id AND status='DRAFT' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'WEB05_PROOF_TENANT_DENIED' USING ERRCODE='42501'; END IF;
  INSERT INTO public."MarketplaceWeb05ApprovalProofNonce"(nonce,"policyId","tenantId","actorId","expiresAt")
    VALUES (p_nonce::uuid,p_policy_id,p_tenant_id,p_actor_id,p_expires_at);
  -- This pre-existing SECURITY DEFINER function revalidates the active Platform Owner
  -- and records the immutable commission-policy approval audit atomically.
  v_result := public."marketplaceWeb05ApproveCommissionPolicy"(p_policy_id,p_actor_id);
  IF v_result IS DISTINCT FROM p_policy_id THEN RAISE EXCEPTION 'WEB05_APPROVAL_RESULT_INVALID'; END IF;
  RETURN v_result;
END $proof$;
ALTER FUNCTION public."marketplaceWeb05ApproveWithProof"(text,text,text,text,bigint,text)
  OWNER TO storvex_marketplace_policy_owner;
REVOKE ALL ON FUNCTION public."marketplaceWeb05ApproveWithProof"(text,text,text,text,bigint,text) FROM PUBLIC;
-- Deliberately no grants to any runtime role. Provision dedicated credentials only after acceptance.
DO $post$
BEGIN
  IF has_function_privilege('storvex_user','public."marketplaceWeb05ApproveWithProof"(text,text,text,text,bigint,text)','EXECUTE')
  THEN RAISE EXCEPTION 'WEB05_PROOF_FUNCTION_EXPOSED'; END IF;
  RAISE NOTICE 'PASS: proof-bound approval installed dormant, without keys or runtime grants';
END $post$;
