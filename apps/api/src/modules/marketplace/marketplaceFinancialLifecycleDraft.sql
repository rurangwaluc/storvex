-- STORVEX / DB-01-D
-- Marketplace financial lifecycle foundation.
--
-- REVIEW ONLY.
-- Do not add to Prisma migrations until isolated
-- PostgreSQL integration and authorization testing.
--
-- No existing tables are altered.
-- No provider transactions, posting or payouts.

CREATE TABLE public."MarketplacePaymentIntent" (
  "id" TEXT PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "countryCode" TEXT NOT NULL DEFAULT 'RW',
  "currency" TEXT NOT NULL DEFAULT 'RWF',
  "amount" BIGINT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'CREATED',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "MPIntent_amount_positive"
    CHECK ("amount" > 0),

  CONSTRAINT "MPIntent_market_check"
    CHECK ("countryCode" = 'RW' AND "currency" = 'RWF'),

  CONSTRAINT "MPIntent_status_check"
    CHECK ("status" IN (
      'CREATED', 'PROCESSING', 'PAID',
      'FAILED', 'CANCELLED', 'EXPIRED'
    )),

  CONSTRAINT "MPIntent_request_fkey"
    FOREIGN KEY ("requestId", "tenantId")
    REFERENCES public."MarketplaceRequest"("id", "tenantId")
    ON DELETE RESTRICT
);

CREATE UNIQUE INDEX "MPIntent_tenant_idempotency_key"
ON public."MarketplacePaymentIntent"
("tenantId", "idempotencyKey");

CREATE UNIQUE INDEX "MPIntent_id_tenant_key"
ON public."MarketplacePaymentIntent"("id", "tenantId");

CREATE INDEX "MPIntent_request_idx"
ON public."MarketplacePaymentIntent"("tenantId", "requestId");


CREATE TABLE public."MarketplacePaymentAttempt" (
  "id" TEXT PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "intentId" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "checkoutReference" TEXT NOT NULL,
  "providerTransactionId" TEXT,
  "amount" BIGINT NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'RWF',
  "status" TEXT NOT NULL DEFAULT 'CREATED',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "verifiedAt" TIMESTAMP(3),

  CONSTRAINT "MPAttempt_amount_positive"
    CHECK ("amount" > 0),

  CONSTRAINT "MPAttempt_currency_check"
    CHECK ("currency" = 'RWF'),

  CONSTRAINT "MPAttempt_status_check"
    CHECK ("status" IN (
      'CREATED', 'PENDING', 'VERIFIED',
      'FAILED', 'EXPIRED'
    )),

  CONSTRAINT "MPAttempt_intent_fkey"
    FOREIGN KEY ("intentId", "tenantId")
    REFERENCES public."MarketplacePaymentIntent"("id", "tenantId")
    ON DELETE RESTRICT
);

CREATE UNIQUE INDEX "MPAttempt_checkout_reference_unique"
ON public."MarketplacePaymentAttempt"("checkoutReference");

CREATE UNIQUE INDEX "MPAttempt_provider_transaction_unique"
ON public."MarketplacePaymentAttempt"
("provider", "providerTransactionId")
WHERE "providerTransactionId" IS NOT NULL;

CREATE UNIQUE INDEX "MPAttempt_id_tenant_key"
ON public."MarketplacePaymentAttempt"("id", "tenantId");

CREATE INDEX "MPAttempt_intent_idx"
ON public."MarketplacePaymentAttempt"("tenantId", "intentId");


CREATE TABLE public."MarketplaceVerifiedTransaction" (
  "id" TEXT PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "intentId" TEXT NOT NULL,
  "attemptId" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "providerTransactionId" TEXT NOT NULL,
  "amount" BIGINT NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'RWF',
  "verifiedAt" TIMESTAMP(3) NOT NULL,
  "evidence" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "MPVerified_amount_positive"
    CHECK ("amount" > 0),

  CONSTRAINT "MPVerified_currency_check"
    CHECK ("currency" = 'RWF'),

  CONSTRAINT "MPVerified_intent_fkey"
    FOREIGN KEY ("intentId", "tenantId")
    REFERENCES public."MarketplacePaymentIntent"("id", "tenantId")
    ON DELETE RESTRICT,

  CONSTRAINT "MPVerified_attempt_fkey"
    FOREIGN KEY ("attemptId", "tenantId")
    REFERENCES public."MarketplacePaymentAttempt"("id", "tenantId")
    ON DELETE RESTRICT
);

CREATE UNIQUE INDEX "MPVerified_attempt_unique"
ON public."MarketplaceVerifiedTransaction"("attemptId");

CREATE UNIQUE INDEX "MPVerified_provider_transaction_unique"
ON public."MarketplaceVerifiedTransaction"
("provider", "providerTransactionId");

CREATE UNIQUE INDEX "MPVerified_id_tenant_key"
ON public."MarketplaceVerifiedTransaction"("id", "tenantId");

CREATE INDEX "MPVerified_intent_idx"
ON public."MarketplaceVerifiedTransaction"("tenantId", "intentId");


CREATE TABLE public."MarketplaceRefund" (
  "id" TEXT PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "transactionId" TEXT NOT NULL,
  "refundReference" TEXT NOT NULL,
  "amount" BIGINT NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'RWF',
  "status" TEXT NOT NULL DEFAULT 'REQUESTED',
  "reason" TEXT,
  "providerRefundId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3),

  CONSTRAINT "MPRefund_amount_positive"
    CHECK ("amount" > 0),

  CONSTRAINT "MPRefund_currency_check"
    CHECK ("currency" = 'RWF'),

  CONSTRAINT "MPRefund_status_check"
    CHECK ("status" IN (
      'REQUESTED', 'PROCESSING',
      'SUCCEEDED', 'FAILED', 'CANCELLED'
    )),

  CONSTRAINT "MPRefund_transaction_fkey"
    FOREIGN KEY ("transactionId", "tenantId")
    REFERENCES public."MarketplaceVerifiedTransaction"("id", "tenantId")
    ON DELETE RESTRICT
);

CREATE UNIQUE INDEX "MPRefund_reference_unique"
ON public."MarketplaceRefund"("refundReference");

CREATE UNIQUE INDEX "MPRefund_provider_ref_unique"
ON public."MarketplaceRefund"("providerRefundId")
WHERE "providerRefundId" IS NOT NULL;

CREATE INDEX "MPRefund_transaction_idx"
ON public."MarketplaceRefund"("tenantId", "transactionId");


CREATE TABLE public."MarketplaceSettlement" (
  "id" TEXT PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "settlementReference" TEXT NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'RWF',
  "amount" BIGINT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "providerTransferId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3),

  CONSTRAINT "MPSettlement_amount_positive"
    CHECK ("amount" > 0),

  CONSTRAINT "MPSettlement_currency_check"
    CHECK ("currency" = 'RWF'),

  CONSTRAINT "MPSettlement_status_check"
    CHECK ("status" IN (
      'DRAFT', 'APPROVED', 'PROCESSING',
      'COMPLETED', 'FAILED', 'CANCELLED'
    )),

  CONSTRAINT "MPSettlement_tenant_fkey"
    FOREIGN KEY ("tenantId")
    REFERENCES public."Tenant"("id")
    ON DELETE RESTRICT
);

CREATE UNIQUE INDEX "MPSettlement_reference_unique"
ON public."MarketplaceSettlement"("settlementReference");

CREATE UNIQUE INDEX "MPSettlement_id_tenant_key"
ON public."MarketplaceSettlement"("id", "tenantId");

CREATE INDEX "MPSettlement_tenant_status_idx"
ON public."MarketplaceSettlement"("tenantId", "status");


CREATE TABLE public."MarketplaceSettlementItem" (
  "id" TEXT PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "settlementId" TEXT NOT NULL,
  "transactionId" TEXT NOT NULL,
  "amount" BIGINT NOT NULL,

  CONSTRAINT "MPSettlementItem_amount_positive"
    CHECK ("amount" > 0),

  CONSTRAINT "MPSettlementItem_settlement_fkey"
    FOREIGN KEY ("settlementId", "tenantId")
    REFERENCES public."MarketplaceSettlement"("id", "tenantId")
    ON DELETE RESTRICT,

  CONSTRAINT "MPSettlementItem_transaction_fkey"
    FOREIGN KEY ("transactionId", "tenantId")
    REFERENCES public."MarketplaceVerifiedTransaction"("id", "tenantId")
    ON DELETE RESTRICT
);

CREATE UNIQUE INDEX "MPSettlementItem_once"
ON public."MarketplaceSettlementItem"
("settlementId", "transactionId");

CREATE INDEX "MPSettlementItem_tenant_idx"
ON public."MarketplaceSettlementItem"("tenantId", "settlementId");


CREATE TABLE public."MarketplaceReconciliation" (
  "id" TEXT PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "reference" TEXT NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'RWF',
  "expectedAmount" BIGINT NOT NULL,
  "verifiedAmount" BIGINT,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "evidence" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "MPReconciliation_expected_nonnegative"
    CHECK ("expectedAmount" >= 0),

  CONSTRAINT "MPReconciliation_verified_nonnegative"
    CHECK ("verifiedAmount" IS NULL OR "verifiedAmount" >= 0),

  CONSTRAINT "MPReconciliation_currency_check"
    CHECK ("currency" = 'RWF'),

  CONSTRAINT "MPReconciliation_status_check"
    CHECK ("status" IN (
      'PENDING', 'MATCHED',
      'MISMATCHED', 'REVIEW_REQUIRED'
    )),

  CONSTRAINT "MPReconciliation_tenant_fkey"
    FOREIGN KEY ("tenantId")
    REFERENCES public."Tenant"("id")
    ON DELETE RESTRICT
);

CREATE UNIQUE INDEX "MPReconciliation_reference_unique"
ON public."MarketplaceReconciliation"
("tenantId", "provider", "reference");

-- All new financial tables remain inaccessible to
-- ordinary application roles until explicitly
-- approved RLS policies and protected functions exist.

REVOKE ALL ON public."MarketplacePaymentIntent" FROM PUBLIC;
REVOKE ALL ON public."MarketplacePaymentAttempt" FROM PUBLIC;
REVOKE ALL ON public."MarketplaceVerifiedTransaction" FROM PUBLIC;
REVOKE ALL ON public."MarketplaceRefund" FROM PUBLIC;
REVOKE ALL ON public."MarketplaceSettlement" FROM PUBLIC;
REVOKE ALL ON public."MarketplaceSettlementItem" FROM PUBLIC;
REVOKE ALL ON public."MarketplaceReconciliation" FROM PUBLIC;

ALTER TABLE public."MarketplacePaymentIntent"
  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplacePaymentIntent"
  FORCE ROW LEVEL SECURITY;

ALTER TABLE public."MarketplacePaymentAttempt"
  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplacePaymentAttempt"
  FORCE ROW LEVEL SECURITY;

ALTER TABLE public."MarketplaceVerifiedTransaction"
  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceVerifiedTransaction"
  FORCE ROW LEVEL SECURITY;

ALTER TABLE public."MarketplaceRefund"
  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceRefund"
  FORCE ROW LEVEL SECURITY;

ALTER TABLE public."MarketplaceSettlement"
  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceSettlement"
  FORCE ROW LEVEL SECURITY;

ALTER TABLE public."MarketplaceSettlementItem"
  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceSettlementItem"
  FORCE ROW LEVEL SECURITY;

ALTER TABLE public."MarketplaceReconciliation"
  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceReconciliation"
  FORCE ROW LEVEL SECURITY;

-- No permissive RLS policies.
-- No application grants.
-- No financial operations enabled.
