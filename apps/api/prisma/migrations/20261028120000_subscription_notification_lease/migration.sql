-- Singleton coordination lease for subscription
-- notification preparation across API instances.
-- No existing tenant, payment, or email data is changed.

CREATE TABLE "SubscriptionNotificationLease" (
  "key" TEXT NOT NULL,
  "ownerToken" TEXT,
  "leaseUntil" TIMESTAMP(3),

  CONSTRAINT "SubscriptionNotificationLease_pkey"
    PRIMARY KEY ("key")
);

CREATE INDEX "SubscriptionNotificationLease_leaseUntil_idx"
  ON "SubscriptionNotificationLease"("leaseUntil");
