-- STORVEX / BE-09
-- Source-only protected financial case history.
-- Records review cases, NOT authoritative provider outcomes.
-- No provider execution, accounting posting or production grants.

CREATE TABLE public."MarketplaceBE09FinancialCase" (
  "id" text PRIMARY KEY,
  "tenantId" text NOT NULL,
  "transactionId" text NOT NULL,
  "caseReference" text NOT NULL,
  "caseType" text NOT NULL CHECK (
    "caseType" IN (
      'DISPUTE',
      'CHARGEBACK',
      'REFUND_REVIEW',
      'RECONCILIATION'
    )
  ),
  "currency" text NOT NULL CHECK ("currency" = 'RWF'),
  "amount" bigint NOT NULL CHECK ("amount" >= 0),
  "status" text NOT NULL DEFAULT 'REVIEW_REQUIRED'
    CHECK ("status" = 'REVIEW_REQUIRED'),
  "createdAt" timestamptz NOT NULL DEFAULT transaction_timestamp(),

  CONSTRAINT "BE09_case_identity"
    UNIQUE ("tenantId","caseReference"),

  CONSTRAINT "BE09_case_verified_transaction"
    FOREIGN KEY ("transactionId","tenantId")
    REFERENCES public."MarketplaceVerifiedTransaction"
    ("id","tenantId")
    ON DELETE RESTRICT
);

CREATE TABLE public."MarketplaceBE09FinancialCaseEvent" (
  "id" text PRIMARY KEY,
  "tenantId" text NOT NULL,
  "caseId" text NOT NULL,
  "eventReference" text NOT NULL,
  "eventType" text NOT NULL CHECK (
    "eventType" = 'CASE_OPENED_FOR_REVIEW'
  ),
  "evidence" jsonb NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT transaction_timestamp(),

  CONSTRAINT "BE09_case_event_identity"
    UNIQUE ("tenantId","eventReference"),

  CONSTRAINT "BE09_case_event_parent"
    FOREIGN KEY ("caseId")
    REFERENCES public."MarketplaceBE09FinancialCase"("id")
    ON DELETE RESTRICT
);

CREATE FUNCTION public."marketplaceBE09CaseImmutableGuard"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $guard$
BEGIN
  RAISE EXCEPTION 'BE09_FINANCIAL_HISTORY_IMMUTABLE'
    USING ERRCODE = '23514';
END
$guard$;

CREATE TRIGGER "BE09_case_immutable"
BEFORE UPDATE OR DELETE
ON public."MarketplaceBE09FinancialCase"
FOR EACH ROW
EXECUTE FUNCTION public."marketplaceBE09CaseImmutableGuard"();

CREATE TRIGGER "BE09_case_event_immutable"
BEFORE UPDATE OR DELETE
ON public."MarketplaceBE09FinancialCaseEvent"
FOR EACH ROW
EXECUTE FUNCTION public."marketplaceBE09CaseImmutableGuard"();

ALTER TABLE public."MarketplaceBE09FinancialCase"
ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."MarketplaceBE09FinancialCase"
FORCE ROW LEVEL SECURITY;

ALTER TABLE public."MarketplaceBE09FinancialCaseEvent"
ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."MarketplaceBE09FinancialCaseEvent"
FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public."MarketplaceBE09FinancialCase"
FROM PUBLIC;

REVOKE ALL ON public."MarketplaceBE09FinancialCaseEvent"
FROM PUBLIC;

REVOKE ALL ON FUNCTION
public."marketplaceBE09CaseImmutableGuard"()
FROM PUBLIC;

CREATE FUNCTION public."marketplaceBE09OpenFinancialCaseReview"(
  p_id text,
  p_tenant text,
  p_transaction text,
  p_reference text,
  p_type text,
  p_amount bigint
)
RETURNS TABLE (
  disposition text,
  case_id text
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $fn$
DECLARE
  v_amount bigint;
  v_currency text;
  v_existing record;
BEGIN
  IF p_id IS NULL
     OR p_id !~ '^[A-Za-z0-9_-]{1,100}$'
     OR p_tenant IS NULL
     OR p_tenant !~ '^[A-Za-z0-9_-]{1,100}$'
     OR p_transaction IS NULL
     OR p_transaction !~ '^[A-Za-z0-9_-]{1,100}$'
     OR p_reference IS NULL
     OR p_reference !~ '^[A-Za-z0-9_-]{1,100}$'
     OR p_type IS NULL
     OR p_type NOT IN (
       'DISPUTE',
       'CHARGEBACK',
       'REFUND_REVIEW',
       'RECONCILIATION'
     )
     OR p_amount IS NULL
     OR p_amount < 0 THEN

    RAISE EXCEPTION 'BE09_INVALID_CASE_REQUEST'
      USING ERRCODE = '22023';
  END IF;

  SELECT "amount","currency"
  INTO v_amount,v_currency
  FROM public."MarketplaceVerifiedTransaction"
  WHERE "id" = p_transaction
    AND "tenantId" = p_tenant
  FOR UPDATE;

  IF NOT FOUND OR v_currency <> 'RWF' THEN
    RAISE EXCEPTION 'BE09_TRANSACTION_ACCESS_DENIED'
      USING ERRCODE = '42501';
  END IF;

  IF p_amount > v_amount THEN
    RAISE EXCEPTION 'BE09_CASE_AMOUNT_EXCEEDS_TRANSACTION'
      USING ERRCODE = '23514';
  END IF;

  SELECT *
  INTO v_existing
  FROM public."MarketplaceBE09FinancialCase"
  WHERE "tenantId" = p_tenant
    AND "caseReference" = p_reference;

  IF FOUND THEN
    IF v_existing."id" <> p_id
       OR v_existing."transactionId" <> p_transaction
       OR v_existing."caseType" <> p_type
       OR v_existing."amount" <> p_amount THEN

      RAISE EXCEPTION 'BE09_CASE_REFERENCE_CONFLICT'
        USING ERRCODE = '23505';
    END IF;

    RETURN QUERY SELECT
      'DUPLICATE'::text,
      v_existing."id";
    RETURN;
  END IF;

  INSERT INTO public."MarketplaceBE09FinancialCase" (
    "id","tenantId","transactionId",
    "caseReference","caseType","currency","amount"
  )
  VALUES (
    p_id,p_tenant,p_transaction,
    p_reference,p_type,'RWF',p_amount
  );

  INSERT INTO public."MarketplaceBE09FinancialCaseEvent" (
    "id","tenantId","caseId",
    "eventReference","eventType","evidence"
  )
  VALUES (
    'event_' || p_id,
    p_tenant,
    p_id,
    'opened_' || p_id,
    'CASE_OPENED_FOR_REVIEW',
    jsonb_build_object(
      'caseReference',p_reference,
      'caseType',p_type,
      'amount',p_amount::text,
      'providerEvidenceVerified',false,
      'accountingPosted',false,
      'reviewOnly',true
    )
  );

  RETURN QUERY SELECT 'NEW'::text,p_id;
END
$fn$;

REVOKE ALL ON FUNCTION
public."marketplaceBE09OpenFinancialCaseReview"(
  text,text,text,text,text,bigint
)
FROM PUBLIC;

-- No privileged worker grants.
-- No financial execution authority.
-- No production migration.
