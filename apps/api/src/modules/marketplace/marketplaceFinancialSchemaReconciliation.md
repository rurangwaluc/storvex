# STORVEX — DB-01 Financial Schema Reconciliation

Status: Implementation contract; not production approval.

## Existing Prisma financial foundation

- MarketplaceLedgerEvent: reuse existing model
- MarketplaceLedgerEntry: reuse existing model
- MarketplaceCommissionPolicy: reuse existing model

## Additional marketplace lifecycle models

These seven entities are now represented in the existing
Prisma schema, alongside the three original ledger and
commission-policy models.

Verified:
- All seven lifecycle Prisma models exist.
- Prisma Client generation and schema validation passed.
- All seven generated model delegates are present.
- Monetary fields use BigInt.
- Prisma-generated SQL matches lifecycle SQL column names/types.
- SQL-only CHECK constraints, partial unique indexes, FORCE RLS,
  privileges and protected triggers remain mandatory.
- Ten financial tables passed isolated PostgreSQL assembly tests.
- Restricted-role privilege checks passed.
- The real public database remains unmigrated and fails closed.

Still required before DB-01 acceptance:
- Independent restricted-login authorization.
- Protected database-backed Prisma financial evidence.
- Authoritative seller-payable account mapping and policy snapshot.
- Final migration and integrated security acceptance.

No production migration, financial posting, settlement,
payout or feature activation is authorized.

### MarketplacePaymentIntent

Existing draft definition:

```sql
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
```

### MarketplacePaymentAttempt

Existing draft definition:

```sql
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
```

### MarketplaceVerifiedTransaction

Existing draft definition:

```sql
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
```

### MarketplaceRefund

Existing draft definition:

```sql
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
```

### MarketplaceSettlement

Existing draft definition:

```sql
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
```

### MarketplaceSettlementItem

Existing draft definition:

```sql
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
```

### MarketplaceReconciliation

Existing draft definition:

```sql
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
```

## Existing protection contracts

- marketplaceFinancialIntegrityDraft.sql
- marketplaceFinancialConsistencyDraft.sql
- marketplaceSettlementEligibilityDraft.sql
- marketplaceSettlementRefundReservationDraft.sql

## Integration requirements

- Preserve existing Tenant and MarketplaceRequest relationships.
- Use exact RWF integer amounts (BIGINT / Prisma BigInt).
- Preserve unique provider references and idempotency keys.
- Enforce tenant-bound foreign keys.
- Preserve verified payment, refund and settlement limits.
- Preserve ledger balancing and posted-entry immutability.
- Bind commission calculations to an effective, approved policy.
- Derive seller payable from verified posted ledger evidence.
- Keep settlement approval and payouts disabled until acceptance.
- Validate Prisma migration compatibility in disposable PostgreSQL.
- Verify restricted roles, FORCE RLS and rollback.

## Known outstanding constraints

- MarketplaceRequest subtotal, deliveryFee and total use Float.
- Existing seller-payable reader has only mock Prisma tests.
- Ledger and policy migrations remain review-only.
- Existing database public schema lacks the three financial tables.
- Existing settlement approval lock must remain in place.

## Acceptance boundary

This document records DB-01 implementation requirements.
It does not approve migration, settlement or financial activation.

## Final DB-01 reconciliation decision

### Reconciled schema

The existing Prisma schema contains ten marketplace financial models:
MarketplaceLedgerEvent, MarketplaceLedgerEntry,
MarketplaceCommissionPolicy, MarketplacePaymentIntent,
MarketplacePaymentAttempt, MarketplaceVerifiedTransaction,
MarketplaceRefund, MarketplaceSettlement, MarketplaceSettlementItem
and MarketplaceReconciliation.

The three committed migration contracts are:

1. 20261028150000_marketplace_financial_ledger
2. 20261029143000_marketplace_commission_policy
3. 20261030180000_marketplace_financial_lifecycle

The seven lifecycle tables are additive. Existing ledger and
commission-policy tables must not be recreated.

### Verified acceptance evidence

- Prisma schema validation passed.
- Prisma-generated SQL contains all ten financial tables.
- Three migration files applied together in disposable PostgreSQL.
- All ten resulting financial tables enforced FORCE RLS.
- No PUBLIC financial table grants were detected.
- Protected reader integration passed under restricted credentials.
- Ledger integrity and four PostgreSQL lock scenarios passed.
- Consolidated source regression suite passed 101/101.
- Disposable databases were removed after testing.
- Financial operations remain disabled.

### SQL-only protections

Handwritten migrations must preserve CHECK constraints,
partial unique indexes, composite tenant foreign keys,
restricted privileges, row-level security and financial
integrity triggers. Prisma-generated SQL alone is insufficient.

### Remaining acceptance boundaries

- Full migration compatibility with the existing application
  database has not been established.
- The local database migration history differs from the
  repository migration history. Do not reset or alter it.
- Migration tests used disposable databases and simplified
  parent-table fixtures.
- Full authorization, posting, refund, settlement, policy
  lifecycle and payout acceptance belongs to later milestones.
- No production migration, payment activation or deployment
  is authorized by this reconciliation.

### Git evidence

- 48cfbe3 — financial database foundation.
- 854df88 — seven-table lifecycle migration.

This document records the DB-01 schema reconciliation.
It is not financial-operation or production approval.
