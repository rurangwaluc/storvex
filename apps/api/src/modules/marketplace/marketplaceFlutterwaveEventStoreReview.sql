-- BE-07 REVIEW ONLY: do not apply to live database.
-- DBA must provision a NOLOGIN owner and dedicated executor with restricted connection,
-- and configure FORCE RLS/role access before any future migration.
-- This is a design artifact, deliberately not a deployable migration.
CREATE TABLE IF NOT EXISTS public."MarketplaceFlutterwaveQuarantineEvent" (
  "id" bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  "tenantId" text NOT NULL,
  "reference" text NOT NULL,
  "providerTransactionId" text NOT NULL,
  "country" char(2) NOT NULL,
  "currency" char(3) NOT NULL,
  "amount" bigint NOT NULL CHECK ("amount" > 0),
  "createdAt" timestamptz NOT NULL DEFAULT transaction_timestamp(),
  CONSTRAINT "marketplaceFlutterwaveEventUniqueTx" UNIQUE ("providerTransactionId"),
  CONSTRAINT "marketplaceFlutterwaveEventUniqueReference" UNIQUE ("reference")
);
ALTER TABLE public."MarketplaceFlutterwaveQuarantineEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceFlutterwaveQuarantineEvent" FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public."MarketplaceFlutterwaveQuarantineEvent" FROM PUBLIC;
-- No direct write grant, function or role activation in this review-only file.
