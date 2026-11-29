-- REVIEW ONLY: NOT A DEPLOYMENT OR APPROVAL SCRIPT.
-- Kept separate from tenant-scoped MarketplaceCommissionPolicy and its audit history.
-- Requires a later reviewed migration, platform-owner signed approval and immutable audit enforcement.
-- Never execute as a substitute for that approval workflow.
CREATE TABLE public."MarketplacePlatformCommissionPolicy" (
  "id" text PRIMARY KEY,
  "version" integer NOT NULL UNIQUE CHECK ("version">0),
  "scope" text NOT NULL DEFAULT 'PLATFORM' CHECK ("scope"='PLATFORM'),
  "countryCode" text NOT NULL CHECK ("countryCode"='RW'),
  "currency" text NOT NULL CHECK ("currency"='RWF'),
  "commissionBase" text NOT NULL CHECK ("commissionBase"='ITEM_SUBTOTAL'),
  "rateBps" integer NOT NULL CHECK ("rateBps"=300),
  "sellerBearsProviderFee" boolean NOT NULL CHECK ("sellerBearsProviderFee" IS TRUE),
  "status" text NOT NULL DEFAULT 'DRAFT' CHECK ("status" IN ('DRAFT','APPROVED','CANCELLED')),
  "approvedAt" timestamp(3),
  "approvedByPlatformUserId" text REFERENCES public.platform_users(id) ON DELETE RESTRICT,
  "effectiveFrom" timestamp(3),
  "cancelledAt" timestamp(3),
  "createdAt" timestamp(3) NOT NULL DEFAULT transaction_timestamp(),
  CONSTRAINT platform_policy_draft_guard CHECK (
    ("status"='DRAFT' AND "approvedAt" IS NULL AND "approvedByPlatformUserId" IS NULL AND "effectiveFrom" IS NULL)
    OR ("status" IN ('APPROVED','CANCELLED') AND "approvedAt" IS NOT NULL AND "approvedByPlatformUserId" IS NOT NULL AND "effectiveFrom" IS NOT NULL AND "approvedAt"<="effectiveFrom")
  )
);
ALTER TABLE public."MarketplacePlatformCommissionPolicy" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplacePlatformCommissionPolicy" FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public."MarketplacePlatformCommissionPolicy" FROM PUBLIC;
-- NO RLS POLICIES, NO EXECUTE GRANTS, NO APPROVAL FUNCTION, NO CHECKOUT ROUTING.
