-- STORVEX / DB-01-G
-- Apply AFTER marketplaceFinancialLifecycleDraft.sql.
-- Review-only security draft. No live activation.
-- Assumes tables have the same schema as this function.
-- No direct application table privileges are granted.

-- A verified transaction may belong to only one
-- settlement batch. Corrections require a separately
-- designed reversal workflow.
CREATE UNIQUE INDEX "MPSettlementItem_transaction_once"
ON public."MarketplaceSettlementItem"("transactionId");

-- Prevent settlement items from being reassigned
-- or deleted after their initial creation.
CREATE FUNCTION public."mpSettlementItemGuard"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  verified_amount bigint;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Settlement item is immutable'
      USING ERRCODE = '23514';
  END IF;

  SELECT v."amount" INTO verified_amount
  FROM public."MarketplaceVerifiedTransaction" v
  WHERE v."id" = NEW."transactionId"
    AND v."tenantId" = NEW."tenantId"
  FOR UPDATE;

  IF verified_amount IS NULL
     OR NEW."amount" > verified_amount THEN
    RAISE EXCEPTION 'Settlement item exceeds verified amount'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "mpSettlementItemGuardTrigger"
BEFORE INSERT OR UPDATE OR DELETE
ON public."MarketplaceSettlementItem"
FOR EACH ROW EXECUTE FUNCTION public."mpSettlementItemGuard"();

-- Serialize concurrent refunds against their verified
-- transaction. Include REQUESTED and PROCESSING refunds
-- in the reserved amount to prevent over-allocation.
CREATE FUNCTION public."mpRefundCapGuard"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  verified_amount bigint;
  reserved_amount numeric;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Refund records cannot be deleted'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'UPDATE' AND (
    NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
    OR NEW."transactionId" IS DISTINCT FROM OLD."transactionId"
    OR NEW."refundReference" IS DISTINCT FROM OLD."refundReference"
    OR NEW."amount" IS DISTINCT FROM OLD."amount"
    OR NEW."currency" IS DISTINCT FROM OLD."currency"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
  ) THEN
    RAISE EXCEPTION 'Refund financial identity is immutable'
      USING ERRCODE = '23514';
  END IF;

  SELECT v."amount" INTO verified_amount
  FROM public."MarketplaceVerifiedTransaction" v
  WHERE v."id" = NEW."transactionId"
    AND v."tenantId" = NEW."tenantId"
    AND v."currency" = NEW."currency"
  FOR UPDATE;

  IF verified_amount IS NULL THEN
    RAISE EXCEPTION 'Verified transaction unavailable'
      USING ERRCODE = '23514';
  END IF;

  SELECT COALESCE(SUM(r."amount"), 0)
    INTO reserved_amount
  FROM public."MarketplaceRefund" r
  WHERE r."transactionId" = NEW."transactionId"
    AND r."tenantId" = NEW."tenantId"
    AND r."id" <> NEW."id"
    AND r."status" IN (
      'REQUESTED', 'PROCESSING', 'SUCCEEDED'
    );

  IF NEW."status" IN (
    'REQUESTED', 'PROCESSING', 'SUCCEEDED'
  ) THEN
    reserved_amount := reserved_amount + NEW."amount";
  END IF;

  IF reserved_amount > verified_amount THEN
    RAISE EXCEPTION 'Refund total exceeds verified amount'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "mpRefundCapGuardTrigger"
BEFORE INSERT OR UPDATE OR DELETE
ON public."MarketplaceRefund"
FOR EACH ROW EXECUTE FUNCTION public."mpRefundCapGuard"();

-- Do not allow changing the source amount or identity
-- after a verified provider transaction is recorded.
CREATE FUNCTION public."mpVerifiedTransactionGuard"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Verified transaction is immutable'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "mpVerifiedTransactionGuardTrigger"
BEFORE INSERT OR UPDATE OR DELETE
ON public."MarketplaceVerifiedTransaction"
FOR EACH ROW EXECUTE FUNCTION public."mpVerifiedTransactionGuard"();

REVOKE ALL ON FUNCTION public."mpRefundCapGuard"() FROM PUBLIC;
REVOKE ALL ON FUNCTION public."mpSettlementItemGuard"() FROM PUBLIC;
REVOKE ALL ON FUNCTION public."mpVerifiedTransactionGuard"() FROM PUBLIC;

-- RLS and grants remain unchanged.
-- No payment collection, posting, or payout.
