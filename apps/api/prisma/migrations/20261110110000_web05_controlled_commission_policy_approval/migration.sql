-- STORVEX WEB-05: LOCAL-ONLY, DORMANT controlled commission policy approval.
-- Normal runtime receives NO EXECUTE. No seller amounts or payout release.
DO $pre$
DECLARE v text;
BEGIN
 IF current_database() <> 'storvex_local' THEN RAISE EXCEPTION 'WEB05_LOCAL_ONLY'; END IF;
 SELECT pg_get_functiondef(p.oid) INTO v FROM pg_proc p WHERE p.oid=to_regprocedure('public."marketplaceCommissionPolicyMutationGuard"()');
 IF v IS NULL OR position('Commission policy approval is disabled' in v)=0 OR position('current_user' in v)=0
 THEN RAISE EXCEPTION 'WEB05_UNEXPECTED_POLICY_GUARD'; END IF;
 IF EXISTS(SELECT 1 FROM public."MarketplaceCommissionPolicy" WHERE status='APPROVED')
 THEN RAISE EXCEPTION 'WEB05_EXISTING_APPROVALS_REQUIRE_REVIEW'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN ('storvex_marketplace_policy_owner','storvex_web05_policy_approver') AND (rolcanlogin OR rolsuper OR rolbypassrls))
 THEN RAISE EXCEPTION 'WEB05_PRIVILEGED_ROLE_UNSAFE'; END IF;
 IF EXISTS(SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.roleid WHERE r.rolname IN ('storvex_marketplace_policy_owner','storvex_web05_policy_approver'))
 THEN RAISE EXCEPTION 'WEB05_UNEXPECTED_ROLE_MEMBERS'; END IF;
 IF to_regclass('public."MarketplaceWeb05PolicyApprovalAudit"') IS NOT NULL THEN RAISE EXCEPTION 'WEB05_EXISTING_AUDIT_TABLE_REQUIRES_REVIEW'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public."MarketplaceCommissionPolicy"'::regclass AND tgname='marketplaceCommissionPolicyMutationGuardTrigger' AND tgenabled='O')
 THEN RAISE EXCEPTION 'WEB05_GUARD_TRIGGER_MISSING'; END IF;
END $pre$;
DO $roles$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='storvex_marketplace_policy_owner') THEN CREATE ROLE storvex_marketplace_policy_owner NOLOGIN NOINHERIT; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='storvex_web05_policy_approver') THEN CREATE ROLE storvex_web05_policy_approver NOLOGIN NOINHERIT; END IF;
END $roles$;
CREATE TABLE IF NOT EXISTS public."MarketplaceWeb05PolicyApprovalAudit" (
 "policyId" text PRIMARY KEY REFERENCES public."MarketplaceCommissionPolicy"(id) ON DELETE RESTRICT,
 "tenantId" text NOT NULL REFERENCES public."Tenant"(id) ON DELETE RESTRICT,
 "approvedByPlatformUserId" text NOT NULL REFERENCES public.platform_users(id) ON DELETE RESTRICT,
 "rateBps" integer NOT NULL CHECK ("rateBps"=500),
 "approvedAt" timestamp(3) NOT NULL,
 "effectiveFrom" timestamp(3) NOT NULL,
 "countryCode" text NOT NULL CHECK ("countryCode"='RW'),
 currency text NOT NULL CHECK (currency='RWF')
);
CREATE OR REPLACE FUNCTION public."marketplaceWeb05PolicyAuditImmutable"() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'pg_catalog','pg_temp' AS $immutable$
BEGIN RAISE EXCEPTION 'WEB05_POLICY_AUDIT_IMMUTABLE' USING ERRCODE='23514'; END $immutable$;
REVOKE ALL ON FUNCTION public."marketplaceWeb05PolicyAuditImmutable"() FROM PUBLIC;
CREATE TRIGGER web05_policy_audit_immutable BEFORE UPDATE OR DELETE ON public."MarketplaceWeb05PolicyApprovalAudit"
FOR EACH ROW EXECUTE FUNCTION public."marketplaceWeb05PolicyAuditImmutable"();
REVOKE ALL ON public."MarketplaceWeb05PolicyApprovalAudit" FROM PUBLIC;
ALTER TABLE public."MarketplaceWeb05PolicyApprovalAudit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceWeb05PolicyApprovalAudit" FORCE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA public TO storvex_marketplace_policy_owner,storvex_web05_policy_approver;
-- Existing policy inventory is intentionally narrow: the evidence reader has SELECT only.
-- Abort on unexpected rules rather than accidentally broadening access.
DO $policy_preflight$
BEGIN
 IF EXISTS (
   SELECT 1 FROM pg_policies
   WHERE schemaname='public' AND tablename='MarketplaceCommissionPolicy'
     AND (policyname <> 'web05_evidence_owner_read'
       OR cmd <> 'SELECT'
       OR permissive <> 'PERMISSIVE'
       OR roles <> ARRAY['storvex_web05_evidence_owner']::name[]
       OR qual <> 'true')
 ) THEN RAISE EXCEPTION 'WEB05_UNEXPECTED_POLICY_RLS'; END IF;
 IF NOT EXISTS (
   SELECT 1 FROM pg_policies
   WHERE schemaname='public' AND tablename='MarketplaceCommissionPolicy'
     AND policyname='web05_evidence_owner_read' AND cmd='SELECT'
 ) THEN RAISE EXCEPTION 'WEB05_EVIDENCE_POLICY_MISSING'; END IF;
 IF NOT EXISTS (
   SELECT 1 FROM pg_class WHERE oid='public."MarketplaceCommissionPolicy"'::regclass
   AND relrowsecurity AND relforcerowsecurity
 ) THEN RAISE EXCEPTION 'WEB05_POLICY_RLS_REQUIRED'; END IF;
END $policy_preflight$;
GRANT SELECT, UPDATE ON public."MarketplaceCommissionPolicy" TO storvex_marketplace_policy_owner;
-- SECURITY DEFINER runs as this NOLOGIN owner; FORCE RLS applies to it.
-- These narrow policies permit only draft inspection and the approved transition.
CREATE POLICY web05_policy_owner_select ON public."MarketplaceCommissionPolicy"
 AS PERMISSIVE FOR SELECT TO storvex_marketplace_policy_owner
 USING (status = 'DRAFT' OR status = 'APPROVED');
CREATE POLICY web05_policy_owner_update ON public."MarketplaceCommissionPolicy"
 AS PERMISSIVE FOR UPDATE TO storvex_marketplace_policy_owner
 USING (status = 'DRAFT')
 WITH CHECK (status = 'APPROVED' AND "rateBps" = 500
   AND "countryCode" = 'RW' AND currency = 'RWF'
   AND "commissionBase" = 'ITEM_SUBTOTAL');
GRANT SELECT ON public.platform_users, public."Tenant" TO storvex_marketplace_policy_owner;
GRANT INSERT, SELECT ON public."MarketplaceWeb05PolicyApprovalAudit" TO storvex_marketplace_policy_owner;
CREATE POLICY web05_policy_audit_owner_insert ON public."MarketplaceWeb05PolicyApprovalAudit" FOR INSERT TO storvex_marketplace_policy_owner WITH CHECK (true);
-- Immutable audit; no UPDATE/DELETE granted, and zero UPDATE/DELETE RLS policies.
CREATE OR REPLACE FUNCTION public."marketplaceCommissionPolicyMutationGuard"() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'pg_catalog','pg_temp' AS $guard$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Commission policies cannot be deleted' USING ERRCODE='23514'; END IF;
 IF TG_OP='INSERT' THEN
   IF NEW.status <> 'DRAFT' THEN RAISE EXCEPTION 'Commission policy approval is disabled for direct inserts' USING ERRCODE='23514'; END IF;
   RETURN NEW;
 END IF;
 IF TG_OP='UPDATE' AND current_user='storvex_marketplace_policy_owner' AND OLD.status='DRAFT' AND NEW.status='APPROVED' THEN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW."tenantId" IS DISTINCT FROM OLD."tenantId" OR NEW.version IS DISTINCT FROM OLD.version
   OR NEW."countryCode" IS DISTINCT FROM OLD."countryCode" OR NEW.currency IS DISTINCT FROM OLD.currency
   OR NEW."commissionBase" IS DISTINCT FROM OLD."commissionBase" OR NEW."rateBps" IS DISTINCT FROM OLD."rateBps"
   OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" OR NEW."cancelledAt" IS DISTINCT FROM OLD."cancelledAt"
   OR OLD."approvedAt" IS NOT NULL OR OLD."approvedByPlatformUserId" IS NOT NULL
   OR NEW."rateBps" <> 500 OR NEW."countryCode" <> 'RW' OR NEW.currency <> 'RWF'
   OR NEW."commissionBase" <> 'ITEM_SUBTOTAL' OR NEW."approvedAt" IS NULL OR NEW."approvedByPlatformUserId" IS NULL
   OR NEW."effectiveFrom" IS NULL OR NEW."effectiveFrom" < NEW."approvedAt"
  THEN RAISE EXCEPTION 'WEB05_POLICY_APPROVAL_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF TG_OP='UPDATE' AND current_user='storvex_marketplace_policy_owner' AND OLD.status='DRAFT' AND NEW.status='CANCELLED' THEN
  IF NEW."cancelledAt" IS NULL OR NEW."cancelledAt" < OLD."createdAt"
    OR (to_jsonb(NEW) - 'status' - 'cancelledAt') IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'cancelledAt')
  THEN RAISE EXCEPTION 'Commission policy cancellation forbidden' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 RAISE EXCEPTION 'Commission policy mutation forbidden' USING ERRCODE='23514';
END $guard$;
REVOKE ALL ON FUNCTION public."marketplaceCommissionPolicyMutationGuard"() FROM PUBLIC;
CREATE OR REPLACE FUNCTION public."marketplaceWeb05ApproveCommissionPolicy"(p_policy_id text,p_platform_user_id text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','pg_temp' AS $approve$
DECLARE v public."MarketplaceCommissionPolicy"%ROWTYPE; v_now timestamp(3); v_user_role text; v_active boolean;
BEGIN
 IF current_database()<>'storvex_local' THEN RAISE EXCEPTION 'WEB05_LOCAL_ONLY'; END IF;
 IF p_policy_id IS NULL OR p_platform_user_id IS NULL OR length(trim(p_policy_id))=0 OR length(trim(p_platform_user_id))=0 THEN RAISE EXCEPTION 'WEB05_ID_REQUIRED'; END IF;
 SELECT role::text,"isActive" INTO v_user_role,v_active FROM public.platform_users WHERE id=p_platform_user_id;
 IF v_user_role IS DISTINCT FROM 'PLATFORM_OWNER' OR v_active IS DISTINCT FROM true THEN RAISE EXCEPTION 'WEB05_PLATFORM_OWNER_REQUIRED'; END IF;
 SELECT * INTO v FROM public."MarketplaceCommissionPolicy" WHERE id=p_policy_id FOR UPDATE;
 IF NOT FOUND OR v.status<>'DRAFT' OR v."approvedAt" IS NOT NULL OR v."approvedByPlatformUserId" IS NOT NULL OR v."cancelledAt" IS NOT NULL
 OR v."rateBps"<>500 OR v."countryCode"<>'RW' OR v.currency<>'RWF' OR v."commissionBase"<>'ITEM_SUBTOTAL'
 THEN RAISE EXCEPTION 'WEB05_POLICY_NOT_ELIGIBLE'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('WEB05_POLICY_APPROVAL:'||v."tenantId",0));
 IF EXISTS(SELECT 1 FROM public."MarketplaceCommissionPolicy" p WHERE p."tenantId"=v."tenantId" AND p.status='APPROVED'  AND p."countryCode"='RW' AND p.currency='RWF')
 THEN RAISE EXCEPTION 'WEB05_APPROVED_POLICY_ALREADY_EXISTS'; END IF;
 IF v."effectiveFrom" IS NOT NULL AND v."effectiveFrom" < clock_timestamp() THEN RAISE EXCEPTION 'WEB05_BACKDATED_POLICY'; END IF;
 v_now=date_trunc('milliseconds',clock_timestamp())::timestamp(3);
 UPDATE public."MarketplaceCommissionPolicy" SET status='APPROVED',"approvedAt"=v_now,"approvedByPlatformUserId"=p_platform_user_id,
 "effectiveFrom"=GREATEST(coalesce(v."effectiveFrom",v_now),v_now)
 WHERE id=p_policy_id AND "tenantId"=v."tenantId" AND status='DRAFT';
 IF NOT FOUND THEN RAISE EXCEPTION 'WEB05_RACE_LOST'; END IF;
 INSERT INTO public."MarketplaceWeb05PolicyApprovalAudit"("policyId","tenantId","approvedByPlatformUserId","rateBps","approvedAt","effectiveFrom","countryCode",currency)
 SELECT id,"tenantId","approvedByPlatformUserId","rateBps","approvedAt","effectiveFrom","countryCode",currency FROM public."MarketplaceCommissionPolicy" WHERE id=p_policy_id;
 RETURN p_policy_id;
END $approve$;
ALTER FUNCTION public."marketplaceWeb05ApproveCommissionPolicy"(text,text) OWNER TO storvex_marketplace_policy_owner;
REVOKE ALL ON FUNCTION public."marketplaceWeb05ApproveCommissionPolicy"(text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public."marketplaceWeb05ApproveCommissionPolicy"(text,text) FROM storvex_web05_policy_approver;
-- Deliberate: no executable caller until authenticated platform-owner admission is implemented and accepted.
DO $post$
BEGIN
 IF has_function_privilege('storvex_web05_policy_approver','public."marketplaceWeb05ApproveCommissionPolicy"(text,text)','EXECUTE')
 OR has_function_privilege('be08_restricted_executor','public."marketplaceWeb05ApproveCommissionPolicy"(text,text)','EXECUTE')
 THEN RAISE EXCEPTION 'WEB05_POLICY_FUNCTION_EXPOSED'; END IF;
 RAISE NOTICE 'PASS: controlled 5%% policy approval function installed but no runtime caller authorized';
END $post$;
