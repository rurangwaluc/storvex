-- STORVEX Marketplace Commission Policy
-- REVIEW ONLY / NOT APPROVED FOR DEPLOYMENT.
-- Financial operations and policy approval remain disabled.
-- Protected DB ownership is required before deployment.

CREATE TABLE public."MarketplaceCommissionPolicy" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "countryCode" TEXT NOT NULL DEFAULT 'RW',
  "currency" TEXT NOT NULL DEFAULT 'RWF',
  "commissionBase" TEXT NOT NULL DEFAULT 'ITEM_SUBTOTAL',
  "rateBps" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "effectiveFrom" TIMESTAMP(3),
  "approvedAt" TIMESTAMP(3),
  "approvedByPlatformUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "MarketplaceCommissionPolicy_pkey"
    PRIMARY KEY ("id"),

  CONSTRAINT "MarketplaceCommissionPolicy_version_positive"
    CHECK ("version" > 0),

  CONSTRAINT "MarketplaceCommissionPolicy_rate_range"
    CHECK ("rateBps" BETWEEN 0 AND 10000),

  CONSTRAINT "MarketplaceCommissionPolicy_market_check"
    CHECK ("countryCode" = 'RW' AND "currency" = 'RWF'),

  CONSTRAINT "MarketplaceCommissionPolicy_base_check"
    CHECK ("commissionBase" = 'ITEM_SUBTOTAL'),

  CONSTRAINT "MarketplaceCommissionPolicy_status_check"
    CHECK ("status" IN ('DRAFT', 'APPROVED')),

  CONSTRAINT "MarketplaceCommissionPolicy_approval_check"
    CHECK (
      (
        "status" = 'DRAFT'
        AND "approvedAt" IS NULL
        AND "approvedByPlatformUserId" IS NULL
        AND "effectiveFrom" IS NULL
      )
      OR
      (
        "status" = 'APPROVED'
        AND "approvedAt" IS NOT NULL
        AND "approvedByPlatformUserId" IS NOT NULL
        AND "effectiveFrom" IS NOT NULL
        AND "effectiveFrom" >= "approvedAt"
      )
    )
);

CREATE UNIQUE INDEX
  "MarketplaceCommissionPolicy_tenantId_version_key"
ON public."MarketplaceCommissionPolicy"("tenantId","version");

CREATE INDEX
  "MarketplaceCommissionPolicy_tenantId_status_idx"
ON public."MarketplaceCommissionPolicy"("tenantId","status");

-- Prevent conflicting approved policies for one seller
-- at the same effective timestamp.
CREATE UNIQUE INDEX
  "MarketplaceCommissionPolicy_approved_effective_unique"
ON public."MarketplaceCommissionPolicy"
  ("tenantId", "effectiveFrom")
WHERE "status" = 'APPROVED';

ALTER TABLE public."MarketplaceCommissionPolicy"
ADD CONSTRAINT "MarketplaceCommissionPolicy_tenantId_fkey"
FOREIGN KEY ("tenantId")
REFERENCES public."Tenant"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE public."MarketplaceCommissionPolicy"
ADD CONSTRAINT "MarketplaceCommissionPolicy_approver_fkey"
FOREIGN KEY ("approvedByPlatformUserId")
REFERENCES public."platform_users"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION
  public."marketplaceCommissionPolicyMutationGuard"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION
      'Commission policies cannot be modified or deleted'
      USING ERRCODE = '23514';
  END IF;

  IF NEW."status" <> 'DRAFT' THEN
    RAISE EXCEPTION
      'Commission policy approval is disabled'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER
  "marketplaceCommissionPolicyMutationGuardTrigger"
BEFORE INSERT OR UPDATE OR DELETE
ON public."MarketplaceCommissionPolicy"
FOR EACH ROW
EXECUTE FUNCTION
  public."marketplaceCommissionPolicyMutationGuard"();

REVOKE ALL ON FUNCTION
  public."marketplaceCommissionPolicyMutationGuard"()
FROM PUBLIC;

REVOKE ALL ON public."MarketplaceCommissionPolicy"
FROM PUBLIC;

ALTER TABLE public."MarketplaceCommissionPolicy"
ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."MarketplaceCommissionPolicy"
FORCE ROW LEVEL SECURITY;

-- No permissive policy or application-role grants.
-- No activation of commission approval or posting.
