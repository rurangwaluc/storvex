-- STORVEX: additive protected platform-wide 3% commercial approval.
-- Local review DB only. No payment or checkout activation. Requires existing
-- protected owner, restricted HTTP role, HMAC key and nonce infrastructure.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
DO $guard$
BEGIN
 IF current_database() <> 'storvex_local' THEN RAISE EXCEPTION 'LOCAL_DATABASE_ONLY'; END IF;
 IF to_regclass('public."MarketplacePlatformCommissionPolicy"') IS NULL OR
    to_regclass('public."MarketplacePlatformCommissionApprovalAudit"') IS NULL OR
    to_regclass('public."MarketplaceCommissionApprovalProofKey"') IS NULL OR
    to_regclass('public."MarketplaceCommissionApprovalProofNonce"') IS NULL OR
    to_regclass('public.platform_users') IS NULL THEN RAISE EXCEPTION 'REQUIRED_PROTECTED_SCHEMA_MISSING'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='storvex_marketplace_policy_owner'
   AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls) THEN RAISE EXCEPTION 'POLICY_OWNER_ROLE_UNSAFE'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='storvex_marketplace_approval_http'
   AND rolcanlogin AND NOT rolsuper AND NOT rolbypassrls) THEN RAISE EXCEPTION 'APPROVAL_HTTP_ROLE_UNSAFE'; END IF;
 IF to_regprocedure('public."marketplaceApprovePlatform3PctWithProof"(text,text,text,bigint,text)') IS NOT NULL
 THEN RAISE EXCEPTION 'PROTECTED_APPROVAL_ALREADY_INSTALLED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public."MarketplaceCommissionApprovalProofKey" WHERE id=1 AND octet_length("keyBytes")>=32)
 THEN RAISE EXCEPTION 'PROOF_KEY_NOT_PROVISIONED'; END IF;
 IF EXISTS(SELECT 1 FROM public."MarketplacePlatformCommissionPolicy") OR
    EXISTS(SELECT 1 FROM public."MarketplacePlatformCommissionApprovalAudit")
 THEN RAISE EXCEPTION 'EXISTING_PLATFORM_POLICY_REQUIRES_MANUAL_REVIEW'; END IF;
END $guard$;
ALTER TABLE public."MarketplacePlatformCommissionPolicy" OWNER TO storvex_marketplace_policy_owner;
ALTER TABLE public."MarketplacePlatformCommissionApprovalAudit" OWNER TO storvex_marketplace_policy_owner;
CREATE POLICY platform_commission_owner_policy ON public."MarketplacePlatformCommissionPolicy"
 FOR ALL TO storvex_marketplace_policy_owner USING (true) WITH CHECK (true);
CREATE POLICY platform_commission_owner_audit ON public."MarketplacePlatformCommissionApprovalAudit"
 FOR ALL TO storvex_marketplace_policy_owner USING (true) WITH CHECK (true);
-- Definer is the existing protected NOLOGIN policy owner. Only the restricted
-- HTTP role gains function EXECUTE; it never receives table access.
CREATE FUNCTION public."marketplaceApprovePlatform3PctWithProof"(
 p_policy text,p_actor text,p_nonce text,p_expiry bigint,p_sig text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 v_key bytea;
 v_payload text;
 v_expected text;
 v_now bigint;
 v_approved timestamp(3);
BEGIN
 IF current_database() <> 'storvex_local' OR p_policy IS DISTINCT FROM 'svx_rw_platform_3pct_v1' OR
    p_actor IS NULL OR p_actor !~ '^[A-Za-z0-9_-]{1,128}$' OR
    p_nonce IS NULL OR p_nonce !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR
    p_sig IS NULL OR p_sig !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'PLATFORM_3PCT_INVALID_INPUT' USING ERRCODE='22023';
 END IF;
 v_now:=floor(extract(epoch FROM clock_timestamp()))::bigint;
 IF p_expiry IS NULL OR p_expiry<=v_now OR p_expiry>v_now+120 THEN
   RAISE EXCEPTION 'PLATFORM_3PCT_EXPIRED' USING ERRCODE='42501'; END IF;
 v_payload:=array_to_string(ARRAY['STORVEX_PLATFORM_RW_RWF_3PCT_V1',p_actor,p_policy,p_nonce,p_expiry::text],chr(10));
 SELECT "keyBytes" INTO v_key FROM public."MarketplaceCommissionApprovalProofKey" WHERE id=1;
 IF v_key IS NULL THEN RAISE EXCEPTION 'PLATFORM_3PCT_KEY_MISSING' USING ERRCODE='42501'; END IF;
 v_expected:=encode(public.hmac(convert_to(v_payload,'UTF8'),v_key,'sha256'),'hex');
 IF v_expected IS DISTINCT FROM p_sig THEN RAISE EXCEPTION 'PLATFORM_3PCT_SIGNATURE_DENIED' USING ERRCODE='42501'; END IF;
 -- Recheck the active Platform Owner under a row lock, independently of HTTP.
 PERFORM 1 FROM public.platform_users p WHERE p.id=p_actor AND p.role::text='PLATFORM_OWNER'
   AND p."isActive" IS TRUE FOR UPDATE OF p;
 IF NOT FOUND THEN RAISE EXCEPTION 'PLATFORM_3PCT_OWNER_REQUIRED' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public."MarketplacePlatformCommissionPolicy") THEN
    RAISE EXCEPTION 'PLATFORM_3PCT_ALREADY_DEFINED' USING ERRCODE='23505'; END IF;
 -- The existing protected nonce ledger blocks replay and concurrent duplicates.
 INSERT INTO public."MarketplaceCommissionApprovalProofNonce"("nonce","policyId","actorId","expiresAt")
 VALUES(p_nonce,p_policy,p_actor,p_expiry);
 v_approved:=transaction_timestamp()::timestamp(3);
 INSERT INTO public."MarketplacePlatformCommissionPolicy"(
   "id","version","scope","countryCode","currency","commissionBase","rateBps",
   "sellerBearsProviderFee","status")
 VALUES(p_policy,1,'PLATFORM','RW','RWF','ITEM_SUBTOTAL',300,true,'DRAFT');
 UPDATE public."MarketplacePlatformCommissionPolicy" SET
   "status"='APPROVED',"approvedAt"=v_approved,"effectiveFrom"=v_approved+interval '1 second',
   "approvedByPlatformUserId"=p_actor WHERE "id"=p_policy AND "status"='DRAFT';
 IF NOT FOUND THEN RAISE EXCEPTION 'PLATFORM_3PCT_APPROVAL_CONFLICT' USING ERRCODE='23514'; END IF;
 INSERT INTO public."MarketplacePlatformCommissionApprovalAudit"(
   "id","policyId","version","rateBps","countryCode","currency",
   "approvedByPlatformUserId","approvedAt","effectiveFrom")
 VALUES('svx_rw_platform_3pct_v1_audit',p_policy,1,300,'RW','RWF',p_actor,v_approved,v_approved+interval '1 second');
 RETURN p_policy;
END $fn$;
ALTER FUNCTION public."marketplaceApprovePlatform3PctWithProof"(text,text,text,bigint,text)
 OWNER TO storvex_marketplace_policy_owner;
REVOKE ALL ON FUNCTION public."marketplaceApprovePlatform3PctWithProof"(text,text,text,bigint,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public."marketplaceApprovePlatform3PctWithProof"(text,text,text,bigint,text)
 TO storvex_marketplace_approval_http;
-- No ordinary application role access, no direct table grants.
COMMIT;
