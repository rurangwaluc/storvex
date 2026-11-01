-- STORVEX / DB-03AV
-- Protected payment-intent create-or-reuse draft.
--
-- NOT DEPLOYABLE OR AUTHORIZED FOR EXECUTION.
-- No runtime integration, grants, owner changes or activation.
--
-- The tenantId argument is NOT authentication.
-- A separate trusted authorization boundary must establish
-- tenant ownership before this function can be exposed.
--
-- Execute only inside disposable PostgreSQL test transactions.

CREATE FUNCTION public."marketplaceCreateOrReusePaymentIntentDraft"(
  p_id text,
  p_tenant_id text,
  p_request_id text,
  p_idempotency_key text,
  p_country_code text,
  p_currency text,
  p_amount bigint
)
RETURNS TABLE (
  "intentId" text,
  "created" boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_id text;
  v_request_id text;
  v_country_code text;
  v_currency text;
  v_amount bigint;
  v_created boolean := false;
BEGIN
  IF p_id IS NULL OR p_id = ''
     OR p_tenant_id IS NULL OR p_tenant_id = ''
     OR p_request_id IS NULL OR p_request_id = ''
     OR p_idempotency_key IS NULL OR p_idempotency_key = ''
     OR p_country_code <> 'RW'
     OR p_currency <> 'RWF'
     OR p_amount IS NULL OR p_amount <= 0
  THEN
    RAISE EXCEPTION 'MARKETPLACE_PAYMENT_INTENT_INPUT_INVALID'
      USING ERRCODE = '22023';
  END IF;

  -- The request must belong to the stated tenant.
  -- This checks the data relationship, not caller authorization.
  PERFORM 1
  FROM public."MarketplaceRequest"
  WHERE "id" = p_request_id
    AND "tenantId" = p_tenant_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MARKETPLACE_PAYMENT_REQUEST_MISMATCH'
      USING ERRCODE = '23503';
  END IF;

  -- PostgreSQL's unique (tenantId, idempotencyKey) index
  -- resolves competing inserts across concurrent transactions.
  INSERT INTO public."MarketplacePaymentIntent" (
    "id",
    "tenantId",
    "requestId",
    "idempotencyKey",
    "countryCode",
    "currency",
    "amount",
    "status"
  )
  VALUES (
    p_id,
    p_tenant_id,
    p_request_id,
    p_idempotency_key,
    p_country_code,
    p_currency,
    p_amount,
    'CREATED'
  )
  ON CONFLICT ("tenantId", "idempotencyKey")
  DO NOTHING
  RETURNING "id" INTO v_id;

  v_created := FOUND;

  IF NOT v_created THEN
    SELECT
      i."id",
      i."requestId",
      i."countryCode",
      i."currency",
      i."amount"
    INTO
      v_id,
      v_request_id,
      v_country_code,
      v_currency,
      v_amount
    FROM public."MarketplacePaymentIntent" AS i
    WHERE i."tenantId" = p_tenant_id
      AND i."idempotencyKey" = p_idempotency_key
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'MARKETPLACE_PAYMENT_IDEMPOTENCY_RETRY_REQUIRED'
        USING ERRCODE = '40001';
    END IF;

    IF v_request_id IS DISTINCT FROM p_request_id
       OR v_country_code IS DISTINCT FROM p_country_code
       OR v_currency IS DISTINCT FROM p_currency
       OR v_amount IS DISTINCT FROM p_amount
    THEN
      RAISE EXCEPTION 'MARKETPLACE_PAYMENT_IDEMPOTENCY_CONFLICT'
        USING ERRCODE = '23505';
    END IF;
  END IF;

  IF v_id IS NULL THEN
    RAISE EXCEPTION 'MARKETPLACE_PAYMENT_IDEMPOTENCY_RESULT_INVALID'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN QUERY SELECT v_id, v_created;
END;
$function$;

-- PostgreSQL grants EXECUTE on new functions to PUBLIC
-- by default. Revoke it explicitly.
REVOKE ALL ON FUNCTION
  public."marketplaceCreateOrReusePaymentIntentDraft"(
    text, text, text, text, text, text, bigint
  )
FROM PUBLIC;

-- No GRANT EXECUTE.
-- No ALTER OWNER.
-- No API route.
-- No provider verification.
-- No ledger posting.
-- No financial activation.
