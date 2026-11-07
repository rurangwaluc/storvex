-- WEB-03 schema-compatibility proposal, NOT an approved migration.
-- Do not apply to production. Acceptance harness applies only in its
-- disposable PostgreSQL database, with financial operations disabled.
-- Nullable fields preserve existing records and do not permit posting.
ALTER TABLE public."MarketplacePaymentIntent"
  ADD COLUMN "commissionPolicyId" TEXT,
  ADD COLUMN "commissionBaseAmount" BIGINT,
  ADD COLUMN "commissionRateBps" INTEGER,
  ADD COLUMN "commissionBaseKind" TEXT,
  ADD COLUMN "commissionApprovedAt" TIMESTAMP(3);
