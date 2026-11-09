-- STORVEX local customer OTP. Additive only. Must apply to storvex_local, never production.
CREATE TABLE IF NOT EXISTS "MarketplaceCustomerOtpChallenge" (
  "id" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "purpose" TEXT NOT NULL,
  "codeHash" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "consumedAt" TIMESTAMP(3),
  "name" TEXT,
  "phone" TEXT,
  "countryCode" TEXT,
  "lastSentAt" TIMESTAMP(3) NOT NULL,
  "windowStartedAt" TIMESTAMP(3) NOT NULL,
  "requestCount" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MarketplaceCustomerOtpChallenge_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MarketplaceCustomerOtpChallenge_purpose_check" CHECK ("purpose" IN ('LOGIN','SIGNUP')),
  CONSTRAINT "MarketplaceCustomerOtpChallenge_attempts_check" CHECK ("attempts" >= 0 AND "attempts" <= 5),
  CONSTRAINT "MarketplaceCustomerOtpChallenge_count_check" CHECK ("requestCount" >= 0 AND "requestCount" <= 5)
);
CREATE UNIQUE INDEX IF NOT EXISTS "MarketplaceCustomerOtpChallenge_email_key" ON "MarketplaceCustomerOtpChallenge"("email");
CREATE INDEX IF NOT EXISTS "MarketplaceCustomerOtpChallenge_expiresAt_idx" ON "MarketplaceCustomerOtpChallenge"("expiresAt");

-- Assign table ownership to the existing STORVEX local database user.
ALTER TABLE "MarketplaceCustomerOtpChallenge" OWNER TO storvex_user;
