-- Record the renewal activation outcome on the payment itself.
-- NULL means the historical outcome was not recorded.
-- Do not guess or backfill activation history from current state.

ALTER TABLE "Payment"
  ADD COLUMN "renewalQueuedAfterTrial" BOOLEAN;
