-- STORVEX BE-09 — backend-local refund reservation contract.
-- REVIEW / DISPOSABLE ACCEPTANCE ONLY.
-- No provider refund, settlement, payout or live posting authority.

CREATE TABLE public."MarketplaceBE09RefundReservation" (
  "id" text PRIMARY KEY,
  "tenantId" text NOT NULL,
  "transactionId" text NOT NULL,
  "reference" text NOT NULL,
  "amount" bigint NOT NULL CHECK ("amount" > 0),
  "currency" text NOT NULL CHECK ("currency" = 'RWF'),
  "status" text NOT NULL DEFAULT 'RESERVED'
    CHECK ("status" IN ('RESERVED','REVIEW_REQUIRED')),
  "createdAt" timestamptz NOT NULL DEFAULT transaction_timestamp(),
  CONSTRAINT "BE09_reservation_identity"
    UNIQUE ("tenantId","reference"),
  CONSTRAINT "BE09_reservation_transaction"
    FOREIGN KEY ("transactionId","tenantId")
    REFERENCES public."MarketplaceVerifiedTransaction"("id","tenantId")
    ON DELETE RESTRICT
);

CREATE INDEX "BE09_reservation_transaction_idx"
 ON public."MarketplaceBE09RefundReservation"
 ("tenantId","transactionId");

CREATE TABLE public."MarketplaceBE09AuditEvent" (
  "id" text PRIMARY KEY,
  "tenantId" text NOT NULL,
  "reservationId" text NOT NULL,
  "action" text NOT NULL CHECK ("action" = 'REFUND_RESERVED'),
  "evidence" jsonb NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT transaction_timestamp(),
  CONSTRAINT "BE09_audit_reservation_once"
    UNIQUE ("reservationId","action"),
  CONSTRAINT "BE09_audit_reservation_fkey"
    FOREIGN KEY ("reservationId")
    REFERENCES public."MarketplaceBE09RefundReservation"("id")
    ON DELETE RESTRICT
);

CREATE FUNCTION public."marketplaceBE09ImmutableRecordGuard"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $guard$
BEGIN
  RAISE EXCEPTION 'BE09_IMMUTABLE_FINANCIAL_HISTORY'
    USING ERRCODE='23514';
END
$guard$;

CREATE TRIGGER "BE09_reservation_immutable"
BEFORE UPDATE OR DELETE
ON public."MarketplaceBE09RefundReservation"
FOR EACH ROW
EXECUTE FUNCTION public."marketplaceBE09ImmutableRecordGuard"();

CREATE TRIGGER "BE09_audit_immutable"
BEFORE UPDATE OR DELETE
ON public."MarketplaceBE09AuditEvent"
FOR EACH ROW
EXECUTE FUNCTION public."marketplaceBE09ImmutableRecordGuard"();

REVOKE ALL ON FUNCTION
 public."marketplaceBE09ImmutableRecordGuard"()
FROM PUBLIC;

ALTER TABLE public."MarketplaceBE09RefundReservation"
 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceBE09RefundReservation"
 FORCE ROW LEVEL SECURITY;

ALTER TABLE public."MarketplaceBE09AuditEvent"
 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceBE09AuditEvent"
 FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public."MarketplaceBE09RefundReservation" FROM PUBLIC;
REVOKE ALL ON public."MarketplaceBE09AuditEvent" FROM PUBLIC;

-- SECURITY INVOKER: no application EXECUTE grant.
-- Database administrator is used only for disposable acceptance.
CREATE FUNCTION public."marketplaceBE09ReserveRefundReview"(
 p_id text,
 p_tenant text,
 p_transaction text,
 p_reference text,
 p_amount bigint
)
RETURNS TABLE(disposition text, reservation_id text)
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $fn$
DECLARE
  v_amount bigint;
  v_currency text;
  v_reserved numeric;
  v_prior record;
BEGIN
  IF p_id IS NULL OR p_id !~ '^[A-Za-z0-9_-]{1,100}$'
   OR p_tenant IS NULL OR p_tenant !~ '^[A-Za-z0-9_-]{1,100}$'
   OR p_transaction IS NULL OR p_transaction !~ '^[A-Za-z0-9_-]{1,100}$'
   OR p_reference IS NULL OR p_reference !~ '^[A-Za-z0-9_-]{1,100}$'
   OR p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'BE09_INVALID_REFUND_REQUEST'
      USING ERRCODE='22023';
  END IF;

  -- Serialize every refund reservation for this verified transaction.
  SELECT "amount","currency"
  INTO v_amount,v_currency
  FROM public."MarketplaceVerifiedTransaction"
  WHERE "id"=p_transaction AND "tenantId"=p_tenant
  FOR UPDATE;

  IF NOT FOUND OR v_currency <> 'RWF' THEN
    RAISE EXCEPTION 'BE09_VERIFIED_TRANSACTION_REQUIRED'
      USING ERRCODE='42501';
  END IF;

  -- Same reference is idempotent only for identical financial terms.
  SELECT * INTO v_prior
  FROM public."MarketplaceBE09RefundReservation"
  WHERE "tenantId"=p_tenant AND "reference"=p_reference;

  IF FOUND THEN
    IF v_prior."transactionId" <> p_transaction
       OR v_prior."amount" <> p_amount
       OR v_prior."id" <> p_id THEN
      RAISE EXCEPTION 'BE09_REFUND_REFERENCE_CONFLICT'
        USING ERRCODE='23505';
    END IF;

    RETURN QUERY SELECT 'DUPLICATE'::text, v_prior."id";
    RETURN;
  END IF;

  SELECT COALESCE(SUM("amount"),0)
  INTO v_reserved
  FROM public."MarketplaceBE09RefundReservation"
  WHERE "tenantId"=p_tenant AND "transactionId"=p_transaction;

  IF v_reserved + p_amount > v_amount THEN
    RAISE EXCEPTION 'BE09_REFUND_CAP_EXCEEDED'
      USING ERRCODE='23514';
  END IF;

  INSERT INTO public."MarketplaceBE09RefundReservation"
  ("id","tenantId","transactionId","reference","amount","currency")
  VALUES
  (p_id,p_tenant,p_transaction,p_reference,p_amount,'RWF');

  INSERT INTO public."MarketplaceBE09AuditEvent"
  ("id","tenantId","reservationId","action","evidence")
  VALUES
  (
    'audit_'||p_id,
    p_tenant,
    p_id,
    'REFUND_RESERVED',
    jsonb_build_object(
      'transactionId',p_transaction,
      'refundReference',p_reference,
      'amount',p_amount::text,
      'currency','RWF',
      'reviewOnly',true
    )
  );

  RETURN QUERY SELECT 'NEW'::text,p_id;
END
$fn$;

REVOKE ALL ON FUNCTION
 public."marketplaceBE09ReserveRefundReview"(text,text,text,text,bigint)
FROM PUBLIC;

-- No EXECUTE grants, provider calls or live activation.
