-- STORVEX WEB-05
-- Financial evidence linkage.
-- Additive schema migration.
-- No payment, commission or settlement activation.

ALTER TABLE public."MarketplacePaymentIntent"
  ADD COLUMN "commissionPolicyId" TEXT,
  ADD COLUMN "commissionBaseAmount" BIGINT,
  ADD COLUMN "commissionRateBps" INTEGER,
  ADD COLUMN "commissionBaseKind" TEXT,
  ADD COLUMN "commissionApprovedAt" TIMESTAMP(3);

ALTER TABLE public."MarketplaceVerifiedTransaction"
  ADD COLUMN "commissionSnapshot" JSONB;

ALTER TABLE public."MarketplaceLedgerEvent"
  ADD COLUMN "verifiedTransactionId" TEXT;

CREATE UNIQUE INDEX
  "MarketplaceLedgerEvent_tenantId_verifiedTransactionId_key"
ON public."MarketplaceLedgerEvent"
  ("tenantId", "verifiedTransactionId");
