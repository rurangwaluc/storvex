-- STORVEX subscription email outbox.
-- Delivery is independent of payment finalization.
-- Unique event keys prevent duplicate event rows.

CREATE TABLE "SubscriptionEmailDelivery" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "eventKey" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "recipientEmail" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "leaseUntil" TIMESTAMP(3),
  "providerMessageId" TEXT,
  "lastError" TEXT,
  "sentAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SubscriptionEmailDelivery_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SubscriptionEmailDelivery_eventKey_key"
  ON "SubscriptionEmailDelivery"("eventKey");

CREATE INDEX "SubscriptionEmailDelivery_status_nextAttemptAt_idx"
  ON "SubscriptionEmailDelivery"("status", "nextAttemptAt");

CREATE INDEX "SubscriptionEmailDelivery_status_leaseUntil_idx"
  ON "SubscriptionEmailDelivery"("status", "leaseUntil");

CREATE INDEX "SubscriptionEmailDelivery_tenantId_createdAt_idx"
  ON "SubscriptionEmailDelivery"("tenantId", "createdAt");

ALTER TABLE "SubscriptionEmailDelivery"
  ADD CONSTRAINT "SubscriptionEmailDelivery_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
