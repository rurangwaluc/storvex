-- BE-04: REVIEW-ONLY PROTECTED DRAFT FUNCTION.
-- This file is not a migration. Do not apply without a dedicated-role review.
-- Prerequisite: separate LOGIN role provisioned with EXECUTE only, never app role.
-- Prerequisite: function owner must be storvex_marketplace_policy_owner.
-- Table has FORCE ROW LEVEL SECURITY; explicit narrow owner policies required.
-- No approval, payouts, charges, ledger writes or public route activation.

BEGIN;

-- Reject if trusted protected owner does not exist; no automatic privilege escalation.
DO $guard$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'storvex_marketplace_policy_owner') THEN
    RAISE EXCEPTION 'protected policy owner is not provisioned';
  END IF;
END;
$guard$;

-- The protected owner is the only role that can read/insert draft policy rows.
-- Existing SELECT policies are not modified; this policy has no effect on other roles.
CREATE POLICY "marketplaceCommissionDraftOwnerSelect"
 ON public."MarketplaceCommissionPolicy" FOR SELECT
 TO storvex_marketplace_policy_owner
 USING (true);
CREATE POLICY "marketplaceCommissionDraftOwnerInsert"
 ON public."MarketplaceCommissionPolicy" FOR INSERT
 TO storvex_marketplace_policy_owner
 WITH CHECK (
   "status" = 'DRAFT' AND "approvedAt" IS NULL
   AND "approvedByPlatformUserId" IS NULL
   AND "effectiveFrom" IS NULL AND "cancelledAt" IS NULL
   AND "countryCode" = 'RW' AND "currency" = 'RWF'
   AND "commissionBase" = 'ITEM_SUBTOTAL'
 );

CREATE FUNCTION public."marketplaceCreateCommissionPolicyDraft"(
 p_owner_id text, p_tenant_id text, p_rate_bps integer, p_policy_id text)
RETURNS TABLE (
 "id" text, "tenantId" text, "version" integer,
 "countryCode" text, "currency" text, "commissionBase" text,
 "rateBps" integer, "status" text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fn$
DECLARE v_version integer;
BEGIN
 IF p_owner_id IS NULL OR p_owner_id !~ '^[A-Za-z0-9_-]{1,128}$'
    OR p_tenant_id IS NULL OR p_tenant_id !~ '^[A-Za-z0-9_-]{1,128}$'
    OR p_policy_id IS NULL OR p_policy_id !~ '^[A-Za-z0-9_-]{1,128}$'
    OR p_rate_bps IS NULL OR p_rate_bps NOT BETWEEN 0 AND 10000 THEN
   RAISE EXCEPTION 'invalid commission policy draft request' USING ERRCODE = '22023';
 END IF;

 -- Revalidate live identity under a row lock; never trust HTTP identity alone.
 PERFORM 1 FROM public."platform_users" u
  WHERE u."id" = p_owner_id AND u."role"::text = 'PLATFORM_OWNER'
    AND u."isActive" = true FOR UPDATE;
 IF NOT FOUND THEN
   RAISE EXCEPTION 'platform owner required' USING ERRCODE = '42501';
 END IF;

 -- Lock the explicit tenant to serialize per-tenant version allocation.
 PERFORM 1 FROM public."Tenant" t WHERE t."id" = p_tenant_id FOR UPDATE;
 IF NOT FOUND THEN
   RAISE EXCEPTION 'tenant unavailable' USING ERRCODE = '42501';
 END IF;

 SELECT COALESCE(MAX(p."version"), 0) + 1 INTO v_version
  FROM public."MarketplaceCommissionPolicy" p WHERE p."tenantId" = p_tenant_id;

 RETURN QUERY
 INSERT INTO public."MarketplaceCommissionPolicy" AS p (
  "id", "tenantId", "version", "countryCode", "currency",
  "commissionBase", "rateBps", "status")
 VALUES (p_policy_id, p_tenant_id, v_version, 'RW', 'RWF',
         'ITEM_SUBTOTAL', p_rate_bps, 'DRAFT')
 RETURNING p."id",p."tenantId",p."version",p."countryCode",
           p."currency",p."commissionBase",p."rateBps",p."status";
END;
$fn$;

ALTER FUNCTION public."marketplaceCreateCommissionPolicyDraft"(text,text,integer,text)
 OWNER TO storvex_marketplace_policy_owner;
REVOKE ALL ON FUNCTION public."marketplaceCreateCommissionPolicyDraft"(text,text,integer,text) FROM PUBLIC;
-- No EXECUTE grant in this review artifact.
-- Dedicated credential grants and owner permissions must be reviewed separately.
COMMIT;
