-- STORVEX Marketplace / Protected commission approval
-- REVIEW ONLY. DO NOT APPLY TO PRODUCTION.
--
-- Prerequisites:
-- * Commission policy migration already installed.
-- * storvex_marketplace_policy_owner exists as a NOLOGIN role.
-- * Approved database administrator executes this setup.
-- * Ordinary app and financial roles must NOT be members of
--   the protected owner role.
--
-- No EXECUTE privilege is granted here.
-- An authenticated privileged service must be designed and
-- verified separately before this operation becomes callable.
--
-- This is not a payment or ledger posting operation.

ALTER TABLE public."MarketplaceCommissionPolicy"
  OWNER TO storvex_marketplace_policy_owner;

ALTER FUNCTION
  public."marketplaceCommissionPolicyMutationGuard"()
  OWNER TO storvex_marketplace_policy_owner;

REVOKE ALL ON public."MarketplaceCommissionPolicy"
  FROM PUBLIC;

ALTER TABLE public."MarketplaceCommissionPolicy"
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."MarketplaceCommissionPolicy"
  FORCE ROW LEVEL SECURITY;

-- Protected staff row-lock permissions.
-- FOR UPDATE requires UPDATE privilege in PostgreSQL.
-- Limit that privilege to the primary key and prevent
-- all actual staff updates from this protected role.
-- Deployment requires a separately reviewed administrator.
GRANT SELECT ON public.platform_users
TO storvex_marketplace_policy_owner;

GRANT UPDATE (id) ON public.platform_users
TO storvex_marketplace_policy_owner;

CREATE FUNCTION
  public."marketplacePreventPolicyOwnerStaffMutation"()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF current_user = 'storvex_marketplace_policy_owner' THEN
    RAISE EXCEPTION 'Protected policy owner cannot modify staff'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION
  public."marketplacePreventPolicyOwnerStaffMutation"()
FROM PUBLIC;

CREATE TRIGGER
  "marketplacePreventPolicyOwnerStaffMutationTrigger"
BEFORE UPDATE ON public.platform_users
FOR EACH ROW
EXECUTE FUNCTION
  public."marketplacePreventPolicyOwnerStaffMutation"();

-- Protected table owner may inspect and transition policies.
-- No other database role has a matching permissive policy.
CREATE POLICY "MarketplaceCommissionPolicy_protected_owner"
ON public."MarketplaceCommissionPolicy"
AS PERMISSIVE
FOR ALL TO storvex_marketplace_policy_owner
USING (true)
WITH CHECK (true);

-- Replace the provisional mutation guard.
-- Once APPROVED, a record can never be altered or deleted.
-- DRAFT -> APPROVED is the only permitted UPDATE.
-- The dedicated table owner is the only role allowed
-- to make that transition.
CREATE OR REPLACE FUNCTION
  public."marketplaceCommissionPolicyMutationGuard"()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Commission policy deletion forbidden'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'Direct commission approval forbidden'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD."status" = 'DRAFT'
     AND NEW."status" = 'CANCELLED'
     AND current_user = 'storvex_marketplace_policy_owner'
     AND NEW."cancelledAt" IS NOT NULL
     AND NEW."cancelledAt" >= OLD."createdAt"
     AND NEW."id" IS NOT DISTINCT FROM OLD."id"
     AND NEW."tenantId" IS NOT DISTINCT FROM OLD."tenantId"
     AND NEW."version" IS NOT DISTINCT FROM OLD."version"
     AND NEW."countryCode" IS NOT DISTINCT FROM OLD."countryCode"
     AND NEW."currency" IS NOT DISTINCT FROM OLD."currency"
     AND NEW."commissionBase" IS NOT DISTINCT FROM OLD."commissionBase"
     AND NEW."rateBps" IS NOT DISTINCT FROM OLD."rateBps"
     AND NEW."createdAt" IS NOT DISTINCT FROM OLD."createdAt"
     AND NEW."effectiveFrom" IS NOT DISTINCT FROM OLD."effectiveFrom"
     AND NEW."approvedAt" IS NOT DISTINCT FROM OLD."approvedAt"
     AND NEW."approvedByPlatformUserId"
         IS NOT DISTINCT FROM OLD."approvedByPlatformUserId"
  THEN
    RETURN NEW;
  END IF;

  IF OLD."status" <> 'DRAFT'
     OR NEW."status" <> 'APPROVED'
     OR NEW."cancelledAt" IS NOT NULL
     OR current_user <> 'storvex_marketplace_policy_owner'
     OR NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
     OR NEW."version" IS DISTINCT FROM OLD."version"
     OR NEW."countryCode" IS DISTINCT FROM OLD."countryCode"
     OR NEW."currency" IS DISTINCT FROM OLD."currency"
     OR NEW."commissionBase" IS DISTINCT FROM OLD."commissionBase"
     OR NEW."rateBps" IS DISTINCT FROM OLD."rateBps"
     OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
     OR NEW."approvedAt" IS NULL
     OR NEW."approvedByPlatformUserId" IS NULL
     OR NEW."effectiveFrom" IS NULL
  THEN
    RAISE EXCEPTION 'Commission policy mutation forbidden'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION
  public."marketplaceCommissionPolicyMutationGuard"()
FROM PUBLIC;

-- Immutable Marketplace commission approval history.
-- This records the actual approved policy snapshot.
-- Approval and audit insertion must commit atomically.
CREATE TABLE public."MarketplaceCommissionApprovalAudit" (
  "policyId" TEXT PRIMARY KEY
    REFERENCES public."MarketplaceCommissionPolicy"("id")
    ON DELETE RESTRICT,
  "tenantId" TEXT NOT NULL
    REFERENCES public."Tenant"("id") ON DELETE RESTRICT,
  "version" INTEGER NOT NULL,
  "rateBps" INTEGER NOT NULL
    CHECK ("rateBps" BETWEEN 0 AND 10000),
  "approvedByPlatformUserId" TEXT NOT NULL
    REFERENCES public.platform_users(id) ON DELETE RESTRICT,
  "approvedAt" TIMESTAMP(3) NOT NULL,
  "effectiveFrom" TIMESTAMP(3) NOT NULL,
  "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MarketplaceCommissionApprovalAudit_time_check"
    CHECK ("effectiveFrom" >= "approvedAt")
);

ALTER TABLE public."MarketplaceCommissionApprovalAudit"
  OWNER TO storvex_marketplace_policy_owner;

REVOKE ALL ON public."MarketplaceCommissionApprovalAudit"
  FROM PUBLIC;

ALTER TABLE public."MarketplaceCommissionApprovalAudit"
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."MarketplaceCommissionApprovalAudit"
  FORCE ROW LEVEL SECURITY;

CREATE POLICY "MarketplaceCommissionApprovalAudit_protected_owner"
ON public."MarketplaceCommissionApprovalAudit"
AS PERMISSIVE
FOR ALL TO storvex_marketplace_policy_owner
USING (true)
WITH CHECK (true);

CREATE FUNCTION
  public."marketplaceCommissionApprovalAuditImmutable"()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Commission approval audit is immutable'
    USING ERRCODE = '23514';
END;
$$;

ALTER FUNCTION
  public."marketplaceCommissionApprovalAuditImmutable"()
  OWNER TO storvex_marketplace_policy_owner;

REVOKE ALL ON FUNCTION
  public."marketplaceCommissionApprovalAuditImmutable"()
FROM PUBLIC;

CREATE TRIGGER
  "marketplaceCommissionApprovalAuditImmutableTrigger"
BEFORE UPDATE OR DELETE
ON public."MarketplaceCommissionApprovalAudit"
FOR EACH ROW
EXECUTE FUNCTION
  public."marketplaceCommissionApprovalAuditImmutable"();

-- Protected approval function. The invoking role must
-- eventually be a separately authenticated service role,
-- NOT the ordinary application database user.
--
-- SECURITY DEFINER executes using the protected owner's
-- privileges. No role receives EXECUTE in this file.
CREATE FUNCTION
  public."marketplaceApproveCommissionPolicy"(
    p_policy_id text,
    p_platform_user_id text,
    p_effective_from timestamp(3)
  )
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_actor_id text;
  v_policy_id text;
  v_tenant_id text;
BEGIN
  IF p_policy_id IS NULL OR length(p_policy_id) = 0
     OR p_platform_user_id IS NULL
     OR length(p_platform_user_id) = 0
     OR p_effective_from IS NULL
  THEN
    RAISE EXCEPTION 'Commission approval inputs required'
      USING ERRCODE = '22023';
  END IF;

  -- Lock the platform staff record. The protected owner
  -- must have narrowly provisioned SELECT and UPDATE rights
  -- on platform_users for this operation to succeed.
  SELECT p.id INTO v_actor_id
  FROM public.platform_users p
  WHERE p.id = p_platform_user_id
    AND p.role::text = 'PLATFORM_OWNER'
    AND p."isActive" IS TRUE
  FOR UPDATE OF p;

  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Active platform owner required'
      USING ERRCODE = '42501';
  END IF;

  -- Lock only the requested draft.
  SELECT c."id", c."tenantId"
    INTO v_policy_id, v_tenant_id
  FROM public."MarketplaceCommissionPolicy" c
  WHERE c."id" = p_policy_id
    AND c."status" = 'DRAFT'
  FOR UPDATE OF c;

  IF v_policy_id IS NULL THEN
    RAISE EXCEPTION 'Commission policy draft unavailable'
      USING ERRCODE = '23514';
  END IF;

  IF p_effective_from < clock_timestamp() THEN
    RAISE EXCEPTION 'Effective date must be in the future'
      USING ERRCODE = '23514';
  END IF;

  UPDATE public."MarketplaceCommissionPolicy" c
  SET "status" = 'APPROVED',
      "approvedAt" = clock_timestamp(),
      "approvedByPlatformUserId" = v_actor_id,
      "effectiveFrom" = p_effective_from
  WHERE c."id" = v_policy_id
    AND c."tenantId" = v_tenant_id
    AND c."status" = 'DRAFT';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Commission approval not completed'
      USING ERRCODE = '23514';
  END IF;

  -- The audit snapshot is inserted in the same transaction
  -- as approval. A failed audit insert reverses the approval.
  INSERT INTO public."MarketplaceCommissionApprovalAudit" (
    "policyId",
    "tenantId",
    "version",
    "rateBps",
    "approvedByPlatformUserId",
    "approvedAt",
    "effectiveFrom"
  )
  SELECT
    c."id",
    c."tenantId",
    c."version",
    c."rateBps",
    c."approvedByPlatformUserId",
    c."approvedAt",
    c."effectiveFrom"
  FROM public."MarketplaceCommissionPolicy" c
  WHERE c."id" = v_policy_id
    AND c."status" = 'APPROVED';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Commission approval audit missing'
      USING ERRCODE = '23514';
  END IF;

  RETURN v_policy_id;
END;
$$;

ALTER FUNCTION
  public."marketplaceApproveCommissionPolicy"(
    text, text, timestamp(3)
  )
  OWNER TO storvex_marketplace_policy_owner;

REVOKE ALL ON FUNCTION
  public."marketplaceApproveCommissionPolicy"(
    text, text, timestamp(3)
  )
FROM PUBLIC;

-- IMPORTANT:
-- PostgreSQL function ownership and EXECUTE permissions
-- are not a substitute for authenticating the caller.
-- Never grant this function to storvex_user.
-- No authenticated approval service is connected yet.
