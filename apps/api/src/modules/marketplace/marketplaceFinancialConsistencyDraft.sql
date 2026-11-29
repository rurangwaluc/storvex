-- STORVEX / DB-01-I
-- Draft, applied after lifecycle and integrity SQL.
-- No operational financial privileges are granted.
-- Payment collection, posting and payouts stay disabled.

CREATE FUNCTION public."mpVerifiedConsistencyGuard"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  attempt_record record;
  intent_record record;
BEGIN
  SELECT *
  INTO attempt_record
  FROM public."MarketplacePaymentAttempt"
  WHERE "id" = NEW."attemptId"
    AND "tenantId" = NEW."tenantId"
  FOR UPDATE;

  IF NOT FOUND
     OR attempt_record."intentId" <> NEW."intentId"
     OR attempt_record."status" <> 'VERIFIED'
     OR attempt_record."provider" <> NEW."provider"
     OR attempt_record."providerTransactionId"
          IS DISTINCT FROM NEW."providerTransactionId"
     OR attempt_record."amount" <> NEW."amount"
     OR attempt_record."currency" <> NEW."currency"
     OR attempt_record."verifiedAt" IS NULL
  THEN
    RAISE EXCEPTION 'Payment attempt evidence mismatch'
      USING ERRCODE = '23514';
  END IF;

  SELECT *
  INTO intent_record
  FROM public."MarketplacePaymentIntent"
  WHERE "id" = NEW."intentId"
    AND "tenantId" = NEW."tenantId"
  FOR UPDATE;

  IF NOT FOUND
     OR intent_record."status" <> 'PROCESSING'
     OR intent_record."amount" <> NEW."amount"
     OR intent_record."currency" <> NEW."currency"
  THEN
    RAISE EXCEPTION 'Payment intent evidence mismatch'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "mpVerifiedConsistencyTrigger"
BEFORE INSERT
ON public."MarketplaceVerifiedTransaction"
FOR EACH ROW
EXECUTE FUNCTION public."mpVerifiedConsistencyGuard"();


CREATE FUNCTION public."mpPaymentEvidenceLockGuard"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Payment evidence deletion prohibited'
      USING ERRCODE = '23514';
  END IF;

  IF TG_TABLE_NAME = 'MarketplacePaymentAttempt' THEN
    IF TG_OP = 'UPDATE'
       AND EXISTS (
         SELECT 1
         FROM public."MarketplaceVerifiedTransaction" v
         WHERE v."attemptId" = OLD."id"
       )
    THEN
      RAISE EXCEPTION 'Verified payment attempt immutable'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF TG_TABLE_NAME = 'MarketplacePaymentIntent' THEN
    IF TG_OP = 'UPDATE'
       AND EXISTS (
         SELECT 1
         FROM public."MarketplaceVerifiedTransaction" v
         WHERE v."intentId" = OLD."id"
       )
       AND (
         NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
         OR NEW."requestId" IS DISTINCT FROM OLD."requestId"
         OR NEW."amount" IS DISTINCT FROM OLD."amount"
         OR NEW."currency" IS DISTINCT FROM OLD."currency"
         OR NEW."idempotencyKey" IS DISTINCT FROM OLD."idempotencyKey"
       )
    THEN
      RAISE EXCEPTION 'Verified payment intent immutable'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "mpPaymentAttemptLockTrigger"
BEFORE UPDATE OR DELETE
ON public."MarketplacePaymentAttempt"
FOR EACH ROW
EXECUTE FUNCTION public."mpPaymentEvidenceLockGuard"();

CREATE TRIGGER "mpPaymentIntentLockTrigger"
BEFORE UPDATE OR DELETE
ON public."MarketplacePaymentIntent"
FOR EACH ROW
EXECUTE FUNCTION public."mpPaymentEvidenceLockGuard"();


CREATE FUNCTION public."mpRefundLifecycleGuard"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_OP <> 'UPDATE' THEN
    RETURN NEW;
  END IF;

  IF NEW."reason" IS DISTINCT FROM OLD."reason"
     OR NEW."providerRefundId" IS DISTINCT FROM OLD."providerRefundId"
        AND OLD."providerRefundId" IS NOT NULL
  THEN
    RAISE EXCEPTION 'Refund metadata modification denied'
      USING ERRCODE = '23514';
  END IF;

  IF NEW."status" = OLD."status" THEN
    IF NEW."completedAt" IS DISTINCT FROM OLD."completedAt"
       OR NEW."providerRefundId" IS DISTINCT FROM OLD."providerRefundId"
    THEN
      RAISE EXCEPTION 'Refund update requires transition'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF NOT (
    (OLD."status" = 'REQUESTED'
      AND NEW."status" IN ('PROCESSING','CANCELLED','FAILED'))
    OR
    (OLD."status" = 'PROCESSING'
      AND NEW."status" IN ('SUCCEEDED','FAILED'))
  ) THEN
    RAISE EXCEPTION 'Invalid refund status transition'
      USING ERRCODE = '23514';
  END IF;

  IF NEW."status" IN ('SUCCEEDED','FAILED','CANCELLED')
     AND NEW."completedAt" IS NULL
  THEN
    RAISE EXCEPTION 'Refund terminal time required'
      USING ERRCODE = '23514';
  END IF;

  IF NEW."status" = 'PROCESSING'
     AND NEW."completedAt" IS NOT NULL
  THEN
    RAISE EXCEPTION 'Refund processing cannot be completed'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "mpRefundLifecycleTrigger"
BEFORE UPDATE
ON public."MarketplaceRefund"
FOR EACH ROW
EXECUTE FUNCTION public."mpRefundLifecycleGuard"();


CREATE FUNCTION public."mpSettlementLifecycleGuard"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  item_total numeric;
  item_count bigint;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Settlement deletion prohibited'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'Settlement must begin as draft'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
     OR NEW."settlementReference"
        IS DISTINCT FROM OLD."settlementReference"
     OR NEW."currency" IS DISTINCT FROM OLD."currency"
     OR NEW."amount" IS DISTINCT FROM OLD."amount"
     OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
  THEN
    RAISE EXCEPTION 'Settlement identity immutable'
      USING ERRCODE = '23514';
  END IF;

  IF NOT (
    (OLD."status" = 'DRAFT'
      AND NEW."status" IN ('APPROVED','CANCELLED'))
    OR
    (OLD."status" = 'APPROVED'
      AND NEW."status" IN ('PROCESSING','CANCELLED'))
    OR
    (OLD."status" = 'PROCESSING'
      AND NEW."status" IN ('COMPLETED','FAILED'))
  ) THEN
    RAISE EXCEPTION 'Invalid settlement transition'
      USING ERRCODE = '23514';
  END IF;

  IF NEW."status" = 'APPROVED' THEN
    SELECT COALESCE(SUM("amount"),0), COUNT(*)
    INTO item_total, item_count
    FROM public."MarketplaceSettlementItem"
    WHERE "settlementId" = OLD."id"
      AND "tenantId" = OLD."tenantId";

    IF item_count = 0 OR item_total <> NEW."amount" THEN
      RAISE EXCEPTION 'Settlement items do not balance'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW."status" = 'COMPLETED'
     AND NEW."completedAt" IS NULL
  THEN
    RAISE EXCEPTION 'Settlement completion time required'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "mpSettlementLifecycleTrigger"
BEFORE INSERT OR UPDATE OR DELETE
ON public."MarketplaceSettlement"
FOR EACH ROW
EXECUTE FUNCTION public."mpSettlementLifecycleGuard"();


-- The previous guard protects the verified amount.
-- This additional guard prevents adding new items
-- to a settlement once it leaves DRAFT.

CREATE FUNCTION public."mpSettlementDraftOnlyGuard"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  current_status text;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RETURN NEW;
  END IF;

  SELECT "status" INTO current_status
  FROM public."MarketplaceSettlement"
  WHERE "id" = NEW."settlementId"
    AND "tenantId" = NEW."tenantId"
  FOR UPDATE;

  IF current_status IS DISTINCT FROM 'DRAFT' THEN
    RAISE EXCEPTION 'Settlement items require draft'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "mpSettlementDraftOnlyTrigger"
BEFORE INSERT
ON public."MarketplaceSettlementItem"
FOR EACH ROW
EXECUTE FUNCTION public."mpSettlementDraftOnlyGuard"();

REVOKE ALL ON FUNCTION
  public."mpVerifiedConsistencyGuard"() FROM PUBLIC;
REVOKE ALL ON FUNCTION
  public."mpPaymentEvidenceLockGuard"() FROM PUBLIC;
REVOKE ALL ON FUNCTION
  public."mpRefundLifecycleGuard"() FROM PUBLIC;
REVOKE ALL ON FUNCTION
  public."mpSettlementLifecycleGuard"() FROM PUBLIC;
REVOKE ALL ON FUNCTION
  public."mpSettlementDraftOnlyGuard"() FROM PUBLIC;

-- These triggers are necessary but do not yet
-- authorize provider payment processing, ledger
-- posting, settlement or payout.
