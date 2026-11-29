-- STORVEX local-only, tenant-scoped signed seller-fee approval; no approvals on installation.
DO $check$
BEGIN
 IF current_database() <> 'storvex_local' THEN RAISE EXCEPTION 'WRONG_DATABASE'; END IF;
 IF to_regprocedure('public."marketplaceWeb05ApproveWithProof"(text,text,text,text,bigint,text)') IS NULL THEN RAISE EXCEPTION 'SIGNED_COMMISSION_APPROVAL_MISSING'; END IF;
 IF to_regclass('public."MarketplaceWeb05SellerFeePolicy"') IS NULL OR to_regclass('public."MarketplaceWeb05SellerFeePolicyAudit"') IS NULL THEN RAISE EXCEPTION 'SELLER_FEE_TABLES_MISSING'; END IF;
 IF to_regclass('public."MarketplaceWeb05ApprovalProofNonce"') IS NULL THEN RAISE EXCEPTION 'NONCE_TABLE_MISSING'; END IF;
 IF to_regprocedure('public."marketplaceWeb05ApproveSellerFeeWithProof"(text,text,text,text,text,bigint,text)') IS NOT NULL THEN RAISE EXCEPTION 'ALREADY_INSTALLED'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='storvex_marketplace_policy_owner' AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls) THEN RAISE EXCEPTION 'POLICY_OWNER_UNSAFE'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='storvex_marketplace_approval_http' AND rolcanlogin AND NOT rolsuper AND NOT rolbypassrls) THEN RAISE EXCEPTION 'APPROVAL_HTTP_ROLE_UNSAFE'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public."MarketplaceCommissionPolicy" WHERE id='6563e579-dc34-48cf-af60-3f1b3b1baf70' AND "tenantId"='27f6b58b-6b89-4aa4-a68e-fa7b21bec8de' AND status='DRAFT' AND "rateBps"=500) THEN RAISE EXCEPTION 'GIZMOCEAN_DRAFT_CHANGED'; END IF;
END $check$;
-- Owner can insert ONLY an approved, audited fee policy by signed, restricted function.
GRANT SELECT, INSERT ON public."MarketplaceWeb05SellerFeePolicy" TO storvex_marketplace_policy_owner;
GRANT SELECT, INSERT ON public."MarketplaceWeb05SellerFeePolicyAudit" TO storvex_marketplace_policy_owner;
CREATE POLICY web05_fee_approval_owner_insert ON public."MarketplaceWeb05SellerFeePolicy" FOR INSERT TO storvex_marketplace_policy_owner WITH CHECK (
 "approvalStatus"='APPROVED' AND "approvedAt" IS NOT NULL AND "approvedByPlatformUserId" IS NOT NULL
 AND "feeBearer"='SELLER' AND "commissionRateBps"=500 AND "feeMeasurement"='VERIFIED_PROVIDER_ACTUAL'
);
CREATE POLICY web05_fee_approval_owner_read ON public."MarketplaceWeb05SellerFeePolicy" FOR SELECT TO storvex_marketplace_policy_owner USING (true);
CREATE POLICY web05_fee_approval_audit_owner_insert ON public."MarketplaceWeb05SellerFeePolicyAudit" FOR INSERT TO storvex_marketplace_policy_owner WITH CHECK (
 "approvalStatus"='APPROVED' AND "approvedAt" IS NOT NULL AND "approvedByPlatformUserId" IS NOT NULL
);
CREATE POLICY web05_fee_approval_audit_owner_read ON public."MarketplaceWeb05SellerFeePolicyAudit" FOR SELECT TO storvex_marketplace_policy_owner USING (true);
CREATE FUNCTION public."marketplaceWeb05ApproveSellerFeeWithProof"(
 p_fee_id text, p_tenant_id text, p_commission_id text, p_actor_id text,
 p_nonce text, p_expires_at bigint, p_signature text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','pg_temp' AS $fee$
DECLARE v_key bytea; v_expected text; v_payload text; v_now bigint; v_commission public."MarketplaceCommissionPolicy"%ROWTYPE;
BEGIN
 IF current_database() <> 'storvex_local' THEN RAISE EXCEPTION 'WEB05_LOCAL_ONLY'; END IF;
 IF p_fee_id !~ '^svx_fee_[0-9a-f]{32}$'
   OR p_tenant_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   OR p_commission_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   OR p_actor_id !~ '^[A-Za-z0-9_-]{1,128}$'
   OR p_nonce !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   OR p_signature !~ '^[0-9a-f]{64}$' OR p_expires_at IS NULL
 THEN RAISE EXCEPTION 'WEB05_FEE_PROOF_INVALID' USING ERRCODE='42501'; END IF;
 v_now := floor(extract(epoch FROM clock_timestamp()))::bigint;
 IF p_expires_at <= v_now OR p_expires_at > v_now + 120 THEN RAISE EXCEPTION 'WEB05_FEE_PROOF_EXPIRED' USING ERRCODE='42501'; END IF;
 SELECT "secretBytes" INTO v_key FROM public."MarketplaceWeb05ApprovalProofKey" WHERE id=1;
 IF v_key IS NULL THEN RAISE EXCEPTION 'WEB05_FEE_PROOF_KEY_MISSING' USING ERRCODE='42501'; END IF;
 v_payload:=array_to_string(ARRAY['STORVEX_WEB05_SELLER_FEE_APPROVAL_V1',p_actor_id,p_tenant_id,p_commission_id,p_fee_id,p_nonce,p_expires_at::text],chr(10));
 v_expected:=encode(public.hmac(convert_to(v_payload,'UTF8'),v_key,'sha256'),'hex');
 IF v_expected IS DISTINCT FROM p_signature THEN RAISE EXCEPTION 'WEB05_FEE_PROOF_BAD_SIGNATURE' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.platform_users WHERE id=p_actor_id AND role::text='PLATFORM_OWNER' AND "isActive" IS TRUE) THEN RAISE EXCEPTION 'WEB05_FEE_OWNER_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO v_commission FROM public."MarketplaceCommissionPolicy" WHERE id=p_commission_id AND "tenantId"=p_tenant_id FOR SHARE;
 IF NOT FOUND OR v_commission.status <> 'APPROVED' OR v_commission."rateBps"<>500 OR v_commission."commissionBase"<>'ITEM_SUBTOTAL' OR v_commission."countryCode"<>'RW' OR v_commission.currency<>'RWF' OR v_commission."approvedAt" IS NULL OR v_commission."cancelledAt" IS NOT NULL OR (v_commission."effectiveFrom" IS NOT NULL AND v_commission."effectiveFrom">clock_timestamp())
 THEN RAISE EXCEPTION 'WEB05_FEE_COMMISSION_NOT_APPROVED' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('WEB05_SELLER_FEE_APPROVAL:'||p_tenant_id,0));
 IF EXISTS (SELECT 1 FROM public."MarketplaceWeb05SellerFeePolicy" WHERE "tenantId"=p_tenant_id AND "commissionPolicyId"=p_commission_id) THEN RAISE EXCEPTION 'WEB05_FEE_ALREADY_EXISTS' USING ERRCODE='23505'; END IF;
 INSERT INTO public."MarketplaceWeb05ApprovalProofNonce"(nonce,"policyId","tenantId","actorId","expiresAt")
 VALUES(p_nonce::uuid,p_commission_id,p_tenant_id,p_actor_id,p_expires_at);
 INSERT INTO public."MarketplaceWeb05SellerFeePolicy"(
 "id","tenantId","commissionPolicyId","provider","countryCode",currency,"feeBearer","commissionRateBps","feeMeasurement","approvalStatus","approvedByPlatformUserId","approvedAt"
 ) VALUES(p_fee_id,p_tenant_id,p_commission_id,'FLUTTERWAVE','RW','RWF','SELLER',500,'VERIFIED_PROVIDER_ACTUAL','APPROVED',p_actor_id,clock_timestamp());
 IF NOT EXISTS(SELECT 1 FROM public."MarketplaceWeb05SellerFeePolicyAudit" WHERE "policyId"=p_fee_id AND "tenantId"=p_tenant_id AND "approvedByPlatformUserId"=p_actor_id AND "approvalStatus"='APPROVED') THEN RAISE EXCEPTION 'WEB05_FEE_AUDIT_MISSING'; END IF;
 RETURN p_fee_id;
END $fee$;
ALTER FUNCTION public."marketplaceWeb05ApproveSellerFeeWithProof"(text,text,text,text,text,bigint,text) OWNER TO storvex_marketplace_policy_owner;
REVOKE ALL ON FUNCTION public."marketplaceWeb05ApproveSellerFeeWithProof"(text,text,text,text,text,bigint,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public."marketplaceWeb05ApproveSellerFeeWithProof"(text,text,text,text,text,bigint,text) TO storvex_marketplace_approval_http;
DO $verify$
BEGIN
 IF has_function_privilege('storvex_marketplace_approval_http','public."marketplaceWeb05ApproveCommissionPolicy"(text,text)','EXECUTE') THEN RAISE EXCEPTION 'DIRECT_COMMISSION_APPROVAL_EXPOSED'; END IF;
 IF NOT has_function_privilege('storvex_marketplace_approval_http','public."marketplaceWeb05ApproveSellerFeeWithProof"(text,text,text,text,text,bigint,text)','EXECUTE') THEN RAISE EXCEPTION 'SIGNED_FEE_APPROVAL_NOT_GRANTED'; END IF;
 IF has_table_privilege('storvex_marketplace_approval_http','public."MarketplaceWeb05SellerFeePolicy"','INSERT') THEN RAISE EXCEPTION 'FEE_TABLE_DIRECT_WRITE_EXPOSED'; END IF;
END $verify$;
