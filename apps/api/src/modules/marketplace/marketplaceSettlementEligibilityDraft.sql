-- STORVEX DB-01-N2
-- Review-only. Apply after existing three draft SQL files.
-- This is not seller payable approval or payout authority.

CREATE FUNCTION public."mpSettlementNetGuard"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  verified_amount bigint;
  reserved_refunds numeric;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RETURN NEW;
  END IF;

  -- Serialize against concurrent refunds for this payment.
  SELECT v."amount"
  INTO verified_amount
  FROM public."MarketplaceVerifiedTransaction" v
  WHERE v."id" = NEW."transactionId"
    AND v."tenantId" = NEW."tenantId"
    AND v."currency" = 'RWF'
  FOR UPDATE;

  IF verified_amount IS NULL THEN
    RAISE EXCEPTION 'Verified payment unavailable'
      USING ERRCODE = '23514';
  END IF;

  SELECT COALESCE(SUM(r."amount"), 0)
  INTO reserved_refunds
  FROM public."MarketplaceRefund" r
  WHERE r."transactionId" = NEW."transactionId"
    AND r."tenantId" = NEW."tenantId"
    AND r."status" IN (
      'REQUESTED', 'PROCESSING', 'SUCCEEDED'
    );

  IF NEW."amount" > verified_amount - reserved_refunds THEN
    RAISE EXCEPTION 'Settlement exceeds unrefunded payment'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "mpSettlementNetGuardTrigger"
BEFORE INSERT
ON public."MarketplaceSettlementItem"
FOR EACH ROW
EXECUTE FUNCTION public."mpSettlementNetGuard"();

-- Seller entitlement is NOT equal to the payment
-- minus refunds. Commission, provider fees, posting,
-- reversals, disputes and approved policy must be
-- established through authoritative ledger evidence.
--
-- Until that contract is implemented, deny approval
-- even when settlement items add up correctly.
CREATE FUNCTION public."mpSettlementApprovalLock"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW."status" IN (
    'APPROVED', 'PROCESSING', 'COMPLETED'
  ) THEN
    RAISE EXCEPTION
      'Settlement approval requires verified seller payable'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "mpSettlementApprovalLockTrigger"
BEFORE INSERT OR UPDATE
ON public."MarketplaceSettlement"
FOR EACH ROW
EXECUTE FUNCTION public."mpSettlementApprovalLock"();

REVOKE ALL ON FUNCTION
  public."mpSettlementNetGuard"() FROM PUBLIC;

REVOKE ALL ON FUNCTION
  public."mpSettlementApprovalLock"() FROM PUBLIC;

-- No application grants, payment posting or payouts.
