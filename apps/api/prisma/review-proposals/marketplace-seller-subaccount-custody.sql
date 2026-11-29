-- STORVEX / SELLER SUBACCOUNT CUSTODY
-- REVIEW ONLY. NOT AN APPROVED MIGRATION.
-- No payment, posting, settlement or payout authorization.
-- Requires separate isolated PostgreSQL security testing.

CREATE TABLE public."MarketplaceSellerSubaccount" (
  "id" TEXT PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "provider" TEXT NOT NULL DEFAULT 'FLUTTERWAVE',
  "providerSubaccountId" TEXT,
  "countryCode" TEXT NOT NULL DEFAULT 'RW',
  "currency" TEXT NOT NULL DEFAULT 'RWF',
  "status" TEXT NOT NULL DEFAULT 'DRAFT',

  "settlementFingerprint" TEXT,
  "verificationEvidenceId" TEXT,
  "verifiedAt" TIMESTAMP(3),

  "splitCheckoutEnabled" BOOLEAN NOT NULL DEFAULT FALSE,
  "payoutEnabled" BOOLEAN NOT NULL DEFAULT FALSE,
  "financialOperationsEnabled" BOOLEAN NOT NULL DEFAULT FALSE,

  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "MPSellerSubaccount_tenant_fkey"
    FOREIGN KEY ("tenantId")
    REFERENCES public."Tenant"("id")
    ON DELETE RESTRICT,

  CONSTRAINT "MPSellerSubaccount_market_check"
    CHECK (
      "provider" = 'FLUTTERWAVE'
      AND "countryCode" = 'RW'
      AND "currency" = 'RWF'
    ),

  CONSTRAINT "MPSellerSubaccount_status_check"
    CHECK ("status" IN (
      'DRAFT',
      'PENDING_VERIFICATION',
      'VERIFIED',
      'SUSPENDED',
      'REPLACED'
    )),

  CONSTRAINT "MPSellerSubaccount_provider_id_check"
    CHECK (
      "providerSubaccountId" IS NULL
      OR "providerSubaccountId" ~ '^RS_[A-Za-z0-9]{12,100}$'
    ),

  CONSTRAINT "MPSellerSubaccount_fingerprint_check"
    CHECK (
      "settlementFingerprint" IS NULL
      OR "settlementFingerprint" ~ '^[a-f0-9]{64}$'
    ),

  CONSTRAINT "MPSellerSubaccount_no_activation"
    CHECK (
      "splitCheckoutEnabled" = FALSE
      AND "payoutEnabled" = FALSE
      AND "financialOperationsEnabled" = FALSE
    )
);

CREATE UNIQUE INDEX "MPSellerSubaccount_provider_unique"
ON public."MarketplaceSellerSubaccount"
("provider", "providerSubaccountId")
WHERE "providerSubaccountId" IS NOT NULL;

CREATE UNIQUE INDEX "MPSellerSubaccount_id_tenant_unique"
ON public."MarketplaceSellerSubaccount"("id", "tenantId");

CREATE INDEX "MPSellerSubaccount_tenant_status_idx"
ON public."MarketplaceSellerSubaccount"
("tenantId", "status");

ALTER TABLE public."MarketplaceSellerSubaccount"
ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."MarketplaceSellerSubaccount"
FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public."MarketplaceSellerSubaccount"
FROM PUBLIC;

-- No access policies or application role grants.
-- No automatic VERIFIED transition.
-- No privileged ownership loader.
-- No provider credentials or banking details stored.
--
-- Future work requires:
-- 1. Dedicated non-bypass restricted database owner.
-- 2. Tenant-scoped authenticated ownership loader.
-- 3. Protected lifecycle transitions and audit records.
-- 4. Provider evidence verification and durable binding.
-- 5. Isolated PostgreSQL privilege and concurrency tests.
-- 6. Separate authorization before any financial activation.
