-- STORVEX / DB-01-D
-- Marketplace financial lifecycle foundation.
--
-- REVIEW ONLY.
-- Do not add to Prisma migrations until isolated
-- PostgreSQL integration and authorization testing.
--
-- No existing tables are altered.
-- No provider transactions, posting or payouts.

-- Required by tenant-scoped payment intent foreign keys.
-- Unique index also rejects duplicate request ownership identities.
CREATE UNIQUE INDEX "MPRequest_id_tenant_key"
ON public."MarketplaceRequest"("id", "tenantId");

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

CREATE UNIQUE INDEX "MPAttempt_id_tenant_intent_key"
ON public."MarketplacePaymentAttempt"
("id", "tenantId", "intentId");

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
    FOREIGN KEY ("attemptId", "tenantId", "intentId")
    REFERENCES public."MarketplacePaymentAttempt"("id", "tenantId", "intentId")
    ON DELETE RESTRICT
);

CREATE UNIQUE INDEX "MPVerified_attempt_unique"
ON public."MarketplaceVerifiedTransaction"("attemptId");

CREATE UNIQUE INDEX "MPVerified_provider_transaction_unique"
ON public."MarketplaceVerifiedTransaction"
("provider", "providerTransactionId");

CREATE UNIQUE INDEX "MPVerified_id_tenant_key"
ON public."MarketplaceVerifiedTransaction"("id", "tenantId");

CREATE UNIQUE INDEX "MPVerified_intent_once"
ON public."MarketplaceVerifiedTransaction"("intentId");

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
  "idempotencyKey" TEXT NOT NULL,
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

CREATE UNIQUE INDEX "MPSettlement_tenant_idempotency_key"
ON public."MarketplaceSettlement"("tenantId", "idempotencyKey");

CREATE UNIQUE INDEX "MPSettlement_provider_transfer_unique"
ON public."MarketplaceSettlement"("providerTransferId")
WHERE "providerTransferId" IS NOT NULL;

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


-- STORVEX / DB-03K: payment transition protection
-- Source-only draft. No financial privileges are granted.

CREATE FUNCTION public."marketplacePaymentIntentTransitionGuard"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF ROW(
    OLD."id",
    OLD."tenantId",
    OLD."requestId",
    OLD."idempotencyKey",
    OLD."countryCode",
    OLD."currency",
    OLD."amount",
    OLD."createdAt"
  ) IS DISTINCT FROM ROW(
    NEW."id",
    NEW."tenantId",
    NEW."requestId",
    NEW."idempotencyKey",
    NEW."countryCode",
    NEW."currency",
    NEW."amount",
    NEW."createdAt"
  ) THEN
    RAISE EXCEPTION 'MARKETPLACE_PAYMENT_INTENT_IDENTITY_IMMUTABLE';
  END IF;

  IF OLD."status" IS DISTINCT FROM NEW."status" THEN
    IF NOT (
      (OLD."status" = 'CREATED'
       AND NEW."status" IN ('PROCESSING', 'CANCELLED', 'EXPIRED'))
      OR
      (OLD."status" = 'PROCESSING'
       AND NEW."status" IN ('PAID', 'FAILED', 'EXPIRED'))
    ) THEN
      RAISE EXCEPTION 'MARKETPLACE_PAYMENT_INTENT_TRANSITION_DENIED';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "MPIntent_transition_guard"
BEFORE UPDATE ON public."MarketplacePaymentIntent"
FOR EACH ROW
EXECUTE FUNCTION public."marketplacePaymentIntentTransitionGuard"();


CREATE FUNCTION public."marketplacePaymentAttemptTransitionGuard"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF ROW(
    OLD."id",
    OLD."tenantId",
    OLD."intentId",
    OLD."provider",
    OLD."checkoutReference",
    OLD."amount",
    OLD."currency",
    OLD."createdAt"
  ) IS DISTINCT FROM ROW(
    NEW."id",
    NEW."tenantId",
    NEW."intentId",
    NEW."provider",
    NEW."checkoutReference",
    NEW."amount",
    NEW."currency",
    NEW."createdAt"
  ) THEN
    RAISE EXCEPTION 'MARKETPLACE_PAYMENT_ATTEMPT_IDENTITY_IMMUTABLE';
  END IF;

  IF OLD."providerTransactionId" IS NOT NULL
     AND OLD."providerTransactionId"
         IS DISTINCT FROM NEW."providerTransactionId" THEN
    RAISE EXCEPTION 'MARKETPLACE_PROVIDER_TRANSACTION_IMMUTABLE';
  END IF;

  IF OLD."status" IS DISTINCT FROM NEW."status" THEN
    IF NOT (
      (OLD."status" = 'CREATED'
       AND NEW."status" IN ('PENDING', 'FAILED', 'EXPIRED'))
      OR
      (OLD."status" = 'PENDING'
       AND NEW."status" IN ('VERIFIED', 'FAILED', 'EXPIRED'))
    ) THEN
      RAISE EXCEPTION 'MARKETPLACE_PAYMENT_ATTEMPT_TRANSITION_DENIED';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "MPAttempt_transition_guard"
BEFORE UPDATE ON public."MarketplacePaymentAttempt"
FOR EACH ROW
EXECUTE FUNCTION public."marketplacePaymentAttemptTransitionGuard"();

CREATE FUNCTION public."marketplaceVerifiedTransactionImmutableGuard"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'MARKETPLACE_VERIFIED_TRANSACTION_IMMUTABLE';
END;
$$;

CREATE TRIGGER "MPVerified_immutable_guard"
BEFORE UPDATE OR DELETE
ON public."MarketplaceVerifiedTransaction"
FOR EACH ROW
EXECUTE FUNCTION public."marketplaceVerifiedTransactionImmutableGuard"();

REVOKE ALL ON FUNCTION
  public."marketplaceVerifiedTransactionImmutableGuard"()
FROM PUBLIC;

REVOKE ALL ON FUNCTION
  public."marketplacePaymentIntentTransitionGuard"()
FROM PUBLIC;

REVOKE ALL ON FUNCTION
  public."marketplacePaymentAttemptTransitionGuard"()
FROM PUBLIC;


-- STORVEX / DB-03X: payment amount consistency
-- Fail closed on amount, currency or tenant mismatch.
-- No financial privileges or payment activation.

CREATE FUNCTION public."marketplacePaymentAttemptConsistencyGuard"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  expected_amount BIGINT;
  expected_currency TEXT;
BEGIN
  SELECT "amount", "currency"
  INTO expected_amount, expected_currency
  FROM public."MarketplacePaymentIntent"
  WHERE "id" = NEW."intentId"
    AND "tenantId" = NEW."tenantId"
  FOR SHARE;

  IF NOT FOUND
     OR NEW."amount" IS DISTINCT FROM expected_amount
     OR NEW."currency" IS DISTINCT FROM expected_currency
  THEN
    RAISE EXCEPTION
      'MARKETPLACE_PAYMENT_ATTEMPT_INTENT_MISMATCH';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "MPAttempt_consistency_guard"
BEFORE INSERT ON public."MarketplacePaymentAttempt"
FOR EACH ROW
EXECUTE FUNCTION public."marketplacePaymentAttemptConsistencyGuard"();

REVOKE ALL ON FUNCTION
  public."marketplacePaymentAttemptConsistencyGuard"()
FROM PUBLIC;


-- STORVEX / DB-03Y: verified transaction consistency
-- Provider confirmation must match the recorded payment attempt.
-- No financial permissions are granted.

CREATE FUNCTION public."marketplaceVerifiedTransactionConsistencyGuard"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  expected_attempt public."MarketplacePaymentAttempt"%ROWTYPE;
BEGIN
  SELECT *
  INTO expected_attempt
  FROM public."MarketplacePaymentAttempt"
  WHERE "id" = NEW."attemptId"
    AND "tenantId" = NEW."tenantId"
    AND "intentId" = NEW."intentId"
  FOR SHARE;

  IF NOT FOUND
     OR expected_attempt."status" IS DISTINCT FROM 'VERIFIED'
     OR expected_attempt."provider" IS DISTINCT FROM NEW."provider"
     OR expected_attempt."providerTransactionId"
        IS DISTINCT FROM NEW."providerTransactionId"
     OR expected_attempt."amount" IS DISTINCT FROM NEW."amount"
     OR expected_attempt."currency" IS DISTINCT FROM NEW."currency"
     OR NEW."providerTransactionId" = ''
  THEN
    RAISE EXCEPTION
      'MARKETPLACE_VERIFIED_TRANSACTION_ATTEMPT_MISMATCH';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "MPVerified_consistency_guard"
BEFORE INSERT ON public."MarketplaceVerifiedTransaction"
FOR EACH ROW
EXECUTE FUNCTION public."marketplaceVerifiedTransactionConsistencyGuard"();

REVOKE ALL ON FUNCTION
  public."marketplaceVerifiedTransactionConsistencyGuard"()
FROM PUBLIC;


-- DB-05: settlement and reconciliation integrity.
-- Source-only until isolated database acceptance.
-- No payout execution privileges are granted.

ALTER TABLE public."MarketplaceSettlement"
ADD CONSTRAINT "MPSettlement_idempotency_nonempty"
CHECK (
  length(btrim("idempotencyKey")) > 0
);


ALTER TABLE public."MarketplaceSettlement"
ADD CONSTRAINT "MPSettlement_state_check"
CHECK ("status" IN (
  'DRAFT', 'APPROVED', 'PROCESSING', 'COMPLETED',
  'FAILED', 'CANCELLED'
));

ALTER TABLE public."MarketplaceReconciliation"
ADD CONSTRAINT "MPReconciliation_amount_nonnegative"
CHECK (
  "expectedAmount" >= 0
  AND (
    "verifiedAmount" IS NULL
    OR "verifiedAmount" >= 0
  )
);

CREATE FUNCTION public."mpSettlementIdentityGuard"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Settlement cannot be deleted'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW."id" IS DISTINCT FROM OLD."id"
       OR NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
       OR NEW."settlementReference" IS DISTINCT FROM OLD."settlementReference"
       OR NEW."idempotencyKey" IS DISTINCT FROM OLD."idempotencyKey"
       OR NEW."currency" IS DISTINCT FROM OLD."currency"
       OR NEW."amount" IS DISTINCT FROM OLD."amount"
       OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
    THEN
      RAISE EXCEPTION 'Settlement identity is immutable'
        USING ERRCODE = '23514';
    END IF;

    IF OLD."status" IN ('COMPLETED', 'FAILED', 'CANCELLED')
       AND NEW."status" IS DISTINCT FROM OLD."status"
    THEN
      RAISE EXCEPTION 'Terminal settlement cannot reopen'
        USING ERRCODE = '23514';
    END IF;

    IF OLD."providerTransferId" IS NOT NULL
       AND NEW."providerTransferId"
           IS DISTINCT FROM OLD."providerTransferId"
    THEN
      RAISE EXCEPTION 'Provider transfer identity is immutable'
        USING ERRCODE = '23514';
    END IF;

    IF NEW."status" IS DISTINCT FROM OLD."status"
       AND NOT (
         (OLD."status" = 'DRAFT'
          AND NEW."status" = 'CANCELLED')
         OR
         (OLD."status" = 'APPROVED'
          AND NEW."status" IN ('PROCESSING', 'CANCELLED'))
         OR
         (OLD."status" = 'PROCESSING'
          AND NEW."status" IN ('COMPLETED', 'FAILED'))
       )
    THEN
      RAISE EXCEPTION 'Settlement transition denied'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "mpSettlementIdentityGuardTrigger"
BEFORE UPDATE OR DELETE
ON public."MarketplaceSettlement"
FOR EACH ROW
EXECUTE FUNCTION public."mpSettlementIdentityGuard"();

REVOKE ALL ON FUNCTION
public."mpSettlementIdentityGuard"() FROM PUBLIC;

CREATE FUNCTION public."mpReconciliationIdentityGuard"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Reconciliation evidence cannot be deleted'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'UPDATE' AND (
    NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
    OR NEW."provider" IS DISTINCT FROM OLD."provider"
    OR NEW."reference" IS DISTINCT FROM OLD."reference"
    OR NEW."currency" IS DISTINCT FROM OLD."currency"
    OR NEW."expectedAmount" IS DISTINCT FROM OLD."expectedAmount"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
  ) THEN
    RAISE EXCEPTION 'Reconciliation identity is immutable'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'UPDATE'
     AND OLD."status" <> 'PENDING'
     AND (
       NEW."status" IS DISTINCT FROM OLD."status"
       OR NEW."verifiedAmount" IS DISTINCT FROM OLD."verifiedAmount"
       OR NEW."evidence" IS DISTINCT FROM OLD."evidence"
     )
  THEN
    RAISE EXCEPTION 'Final reconciliation cannot change'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "mpReconciliationIdentityGuardTrigger"
BEFORE UPDATE OR DELETE
ON public."MarketplaceReconciliation"
FOR EACH ROW
EXECUTE FUNCTION public."mpReconciliationIdentityGuard"();

REVOKE ALL ON FUNCTION
public."mpReconciliationIdentityGuard"() FROM PUBLIC;

-- No INSERT/UPDATE/DELETE granted to application roles.
-- No payout, transfer, refund or ledger posting activated.
