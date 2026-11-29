BEGIN;

CREATE TABLE public."MarketplacePromotionalDispatch" (
  "id" TEXT PRIMARY KEY,
  "campaignId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "messageId" TEXT,
  CONSTRAINT "MPPromo_campaign_buyer_key"
    UNIQUE ("campaignId", "customerId"),
  CONSTRAINT "MPPromo_state_check"
    CHECK ("state" IN (
      'PENDING','SENDING','SENT','SUPPRESSED','REVIEW'
    )),
  CONSTRAINT "MPPromo_attempts_check"
    CHECK ("attempts" >= 0)
);

CREATE INDEX "MPPromo_state_created_idx"
ON public."MarketplacePromotionalDispatch"
("state","createdAt");

COMMIT;
