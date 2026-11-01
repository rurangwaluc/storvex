-- CreateTable
CREATE TABLE "MarketplaceLedgerEvent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "eventReference" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "countryCode" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "sourceSnapshot" JSONB,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "postedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MarketplaceLedgerEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketplaceLedgerEntry" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "accountCode" TEXT NOT NULL,
    "side" TEXT NOT NULL,
    "amount" BIGINT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MarketplaceLedgerEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MarketplaceLedgerEvent_tenantId_createdAt_idx" ON "MarketplaceLedgerEvent"("tenantId", "createdAt");

CREATE INDEX "MarketplaceLedgerEvent_tenantId_status_idx" ON "MarketplaceLedgerEvent"("tenantId", "status");

-- CreateIndex
CREATE INDEX "MarketplaceLedgerEvent_tenantId_requestId_idx" ON "MarketplaceLedgerEvent"("tenantId", "requestId");

-- CreateIndex
CREATE UNIQUE INDEX "MarketplaceLedgerEvent_tenantId_eventReference_key" ON "MarketplaceLedgerEvent"("tenantId", "eventReference");

-- CreateIndex
CREATE UNIQUE INDEX "MarketplaceLedgerEvent_id_tenantId_key" ON "MarketplaceLedgerEvent"("id", "tenantId");

-- CreateIndex
CREATE INDEX "MarketplaceLedgerEntry_tenantId_eventId_idx" ON "MarketplaceLedgerEntry"("tenantId", "eventId");

-- CreateIndex
CREATE INDEX "MarketplaceLedgerEntry_tenantId_accountCode_idx" ON "MarketplaceLedgerEntry"("tenantId", "accountCode");

-- CreateIndex
CREATE UNIQUE INDEX "MarketplaceRequest_id_tenantId_key" ON "MarketplaceRequest"("id", "tenantId");

-- AddForeignKey
ALTER TABLE "MarketplaceLedgerEvent" ADD CONSTRAINT "MarketplaceLedgerEvent_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketplaceLedgerEvent" ADD CONSTRAINT "MarketplaceLedgerEvent_requestId_tenantId_fkey" FOREIGN KEY ("requestId", "tenantId") REFERENCES "MarketplaceRequest"("id", "tenantId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketplaceLedgerEntry" ADD CONSTRAINT "MarketplaceLedgerEntry_eventId_tenantId_fkey" FOREIGN KEY ("eventId", "tenantId") REFERENCES "MarketplaceLedgerEvent"("id", "tenantId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- STORVEX / STEP 351T
-- Financial security foundation.
-- This migration is NOT YET READY TO APPLY:
-- Posting/balancing/immutability triggers and role tests remain pending.

ALTER TABLE public."MarketplaceLedgerEvent"
  ADD CONSTRAINT "MarketplaceLedgerEvent_status_check"
  CHECK ("status" IN ('DRAFT', 'POSTED'));

ALTER TABLE public."MarketplaceLedgerEvent"
  ADD CONSTRAINT "MarketplaceLedgerEvent_postedAt_check"
  CHECK (
    ("status" = 'DRAFT' AND "postedAt" IS NULL)
    OR ("status" = 'POSTED' AND "postedAt" IS NOT NULL)
  );

ALTER TABLE public."MarketplaceLedgerEvent"
  ADD CONSTRAINT "MarketplaceLedgerEvent_RW_currency_check"
  CHECK ("countryCode" = 'RW' AND "currency" = 'RWF');

ALTER TABLE public."MarketplaceLedgerEntry"
  ADD CONSTRAINT "MarketplaceLedgerEntry_amount_positive"
  CHECK ("amount" > 0);

ALTER TABLE public."MarketplaceLedgerEntry"
  ADD CONSTRAINT "MarketplaceLedgerEntry_side_check"
  CHECK ("side" IN ('DEBIT', 'CREDIT'));

-- REVIEW ONLY: This migration is not approved for deployment.
-- Financial access must use verified identity and protected roles.
-- Caller-controlled app.tenant_id is not authorization evidence.
-- RLS alone does not protect against privileged table owners.

REVOKE ALL ON public."MarketplaceLedgerEvent" FROM PUBLIC;
REVOKE ALL ON public."MarketplaceLedgerEntry" FROM PUBLIC;

ALTER TABLE public."MarketplaceLedgerEvent"
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."MarketplaceLedgerEvent"
  FORCE ROW LEVEL SECURITY;

ALTER TABLE public."MarketplaceLedgerEntry"
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."MarketplaceLedgerEntry"
  FORCE ROW LEVEL SECURITY;

CREATE POLICY "MarketplaceLedgerEvent_default_deny"
ON public."MarketplaceLedgerEvent"
AS RESTRICTIVE
FOR ALL TO PUBLIC
USING (false)
WITH CHECK (false);

CREATE POLICY "MarketplaceLedgerEntry_default_deny"
ON public."MarketplaceLedgerEntry"
AS RESTRICTIVE
FOR ALL TO PUBLIC
USING (false)
WITH CHECK (false);

-- STORVEX / STEP 351U
-- Migration draft only. Do not apply until isolated integration
-- tests and approved chart-of-accounts rules are completed.
--
-- PostgreSQL row locks serialize entry changes against posting.
-- SUM(bigint) returns numeric, avoiding bigint accumulator overflow.

CREATE FUNCTION public."marketplaceLedgerEventGuard"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  debit_total numeric;
  credit_total numeric;
  debit_count bigint;
  credit_count bigint;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Marketplace ledger events cannot be deleted'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT'
       OR NEW."postedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'Marketplace ledger must begin as DRAFT'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD."status" = 'POSTED' THEN
    RAISE EXCEPTION 'Posted marketplace ledger event is immutable'
      USING ERRCODE = '23514';
  END IF;

  IF OLD."status" <> 'DRAFT' THEN
    RAISE EXCEPTION 'Invalid marketplace ledger status'
      USING ERRCODE = '23514';
  END IF;

  -- Draft identity and provenance are immutable.
  -- The sole allowed update is DRAFT -> POSTED with postedAt.
  IF NEW."status" <> 'POSTED'
     OR NEW."postedAt" IS NULL
     OR ROW(
       NEW."id",
       NEW."tenantId",
       NEW."requestId",
       NEW."eventReference",
       NEW."eventType",
       NEW."countryCode",
       NEW."currency",
       NEW."sourceSnapshot",
       NEW."createdAt"
     ) IS DISTINCT FROM ROW(
       OLD."id",
       OLD."tenantId",
       OLD."requestId",
       OLD."eventReference",
       OLD."eventType",
       OLD."countryCode",
       OLD."currency",
       OLD."sourceSnapshot",
       OLD."createdAt"
     ) THEN
    RAISE EXCEPTION 'Only balanced DRAFT to POSTED transition is permitted'
      USING ERRCODE = '23514';
  END IF;

  SELECT
    COALESCE(SUM("amount") FILTER (WHERE "side" = 'DEBIT'), 0),
    COALESCE(SUM("amount") FILTER (WHERE "side" = 'CREDIT'), 0),
    COUNT(*) FILTER (WHERE "side" = 'DEBIT'),
    COUNT(*) FILTER (WHERE "side" = 'CREDIT')
  INTO
    debit_total,
    credit_total,
    debit_count,
    credit_count
  FROM public."MarketplaceLedgerEntry"
  WHERE "eventId" = OLD."id"
    AND "tenantId" = OLD."tenantId";

  IF debit_count < 1
     OR credit_count < 1
     OR debit_total <> credit_total THEN
    RAISE EXCEPTION 'Marketplace ledger journal is not balanced'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "marketplaceLedgerEventGuardTrigger"
BEFORE INSERT OR UPDATE OR DELETE
ON public."MarketplaceLedgerEvent"
FOR EACH ROW
EXECUTE FUNCTION public."marketplaceLedgerEventGuard"();


CREATE FUNCTION public."marketplaceLedgerEntryGuard"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  parent_status text;
  parent_id text;
  parent_tenant_id text;
BEGIN
  -- Editing an existing journal line is forbidden.
  -- Draft corrections must delete and recreate entries.
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Marketplace ledger entries cannot be updated'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'DELETE' THEN
    parent_id := OLD."eventId";
    parent_tenant_id := OLD."tenantId";
  ELSE
    parent_id := NEW."eventId";
    parent_tenant_id := NEW."tenantId";
  END IF;

  -- This lock serializes entry mutations with event posting.
  SELECT "status"
  INTO parent_status
  FROM public."MarketplaceLedgerEvent"
  WHERE "id" = parent_id
    AND "tenantId" = parent_tenant_id
  FOR UPDATE;

  IF parent_status IS NULL THEN
    RAISE EXCEPTION 'Marketplace ledger parent is unavailable'
      USING ERRCODE = '23514';
  END IF;

  IF parent_status <> 'DRAFT' THEN
    RAISE EXCEPTION 'Posted marketplace ledger entries are immutable'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "marketplaceLedgerEntryGuardTrigger"
BEFORE INSERT OR UPDATE OR DELETE
ON public."MarketplaceLedgerEntry"
FOR EACH ROW
EXECUTE FUNCTION public."marketplaceLedgerEntryGuard"();

-- DB-06: PostgreSQL functions grant EXECUTE to PUBLIC by default.
-- Trigger guards must not be directly executable by app roles.
REVOKE ALL ON FUNCTION
  public."marketplaceLedgerEventGuard"()
FROM PUBLIC;

REVOKE ALL ON FUNCTION
  public."marketplaceLedgerEntryGuard"()
FROM PUBLIC;
