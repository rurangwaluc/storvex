-- STORVEX DB-01-O
-- Apply after lifecycle, integrity, consistency
-- and settlement eligibility drafts.
-- Review-only: does not establish seller payout eligibility.

CREATE FUNCTION public."mpRefundSettlementReservationGuard"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  payment_amount bigint;
  reserved_refunds numeric;
  reserved_settlements numeric;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  -- Use the same parent lock as the refund-cap
  -- and settlement-item guards. This serializes
  -- competing changes for the same payment.
  SELECT "amount"
    INTO payment_amount
  FROM public."MarketplaceVerifiedTransaction"
  WHERE "id" = NEW."transactionId"
    AND "tenantId" = NEW."tenantId"
  FOR UPDATE;

  IF payment_amount IS NULL THEN
    RAISE EXCEPTION 'Verified payment unavailable'
      USING ERRCODE = '23514';
  END IF;

  SELECT COALESCE(SUM("amount"), 0)
    INTO reserved_refunds
  FROM public."MarketplaceRefund"
  WHERE "transactionId" = NEW."transactionId"
    AND "tenantId" = NEW."tenantId"
    AND "id" <> NEW."id"
    AND "status" IN (
      'REQUESTED', 'PROCESSING', 'SUCCEEDED'
    );

  IF NEW."status" IN (
    'REQUESTED', 'PROCESSING', 'SUCCEEDED'
  ) THEN
    reserved_refunds :=
      reserved_refunds + NEW."amount";
  END IF;

  SELECT COALESCE(SUM("amount"), 0)
    INTO reserved_settlements
  FROM public."MarketplaceSettlementItem"
  WHERE "transactionId" = NEW."transactionId"
    AND "tenantId" = NEW."tenantId";

  IF reserved_refunds + reserved_settlements
     > payment_amount THEN
    RAISE EXCEPTION
      'Refund conflicts with reserved settlement'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "mpRefundSettlementReservationTrigger"
BEFORE INSERT OR UPDATE
ON public."MarketplaceRefund"
FOR EACH ROW
EXECUTE FUNCTION
  public."mpRefundSettlementReservationGuard"();

REVOKE ALL ON FUNCTION
  public."mpRefundSettlementReservationGuard"()
FROM PUBLIC;

-- Settlement approval and payout remain disabled.
