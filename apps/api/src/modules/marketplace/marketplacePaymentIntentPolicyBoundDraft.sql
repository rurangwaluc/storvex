-- BE-08 VERSIONED POLICY SNAPSHOT CONTRACT / REVIEW ONLY / NOT A MIGRATION.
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

CREATE FUNCTION public."marketplaceCreateOrReusePaymentIntentPolicyBoundDraft"(
  p_id text,
  p_tenant_id text,
  p_request_id text,
  p_idempotency_key text,
  p_country_code text,
  p_currency text,
  p_amount bigint,
  p_policy_id text,
  p_base_amount bigint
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
  v_policy record;
  v_policy_id text;
  v_base_amount bigint;
  v_rate_bps integer;
  v_base_kind text;
  v_approved_at timestamp(3);
BEGIN
  IF p_id IS NULL OR p_id = ''
     OR p_tenant_id IS NULL OR p_tenant_id = ''
     OR p_request_id IS NULL OR p_request_id = ''
     OR p_idempotency_key IS NULL OR p_idempotency_key = ''
     OR p_country_code <> 'RW'
     OR p_currency <> 'RWF'
     OR p_amount IS NULL OR p_amount <= 0
     OR p_policy_id IS NULL OR p_policy_id = ''
     OR p_base_amount IS NULL OR p_base_amount < 0 OR p_base_amount > p_amount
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

  -- A trusted, same-transaction snapshot. A policy identifier is not authorization:
  -- the security-definer owner must be exclusively controlled in a disposable test role.
  SELECT p."id", p."rateBps", p."commissionBase", p."approvedAt"::timestamp(3) AS approved_at
  INTO v_policy
  FROM public."MarketplaceCommissionPolicy" AS p
  WHERE p."id" = p_policy_id AND p."tenantId" = p_tenant_id
    AND p."countryCode" = p_country_code AND p."currency" = p_currency
    AND p."status" = 'APPROVED' AND p."approvedAt" IS NOT NULL
    AND p."approvedByPlatformUserId" IS NOT NULL
    AND p."cancelledAt" IS NULL
    AND (p."effectiveFrom" IS NULL OR p."effectiveFrom" <= transaction_timestamp())
    AND p."rateBps" BETWEEN 0 AND 10000
    AND p."commissionBase" IN ('ITEM_SUBTOTAL','GROSS')
  FOR SHARE;
  IF v_policy."id" IS NULL THEN
    RAISE EXCEPTION 'BE08_POLICY_NOT_APPROVED' USING ERRCODE = '42501';
  END IF;
  -- This v2 contract requires exact base evidence supplied by a trusted backend
  -- and reconciled to the order. The SQL verifies GROSS itself. For item subtotal,
  -- authorization must independently establish the exact minor-unit subtotal.
  IF (v_policy."commissionBase" = 'GROSS' AND p_base_amount <> p_amount)
     OR (v_policy."commissionBase" = 'ITEM_SUBTOTAL' AND
         NOT EXISTS (SELECT 1 FROM public."MarketplaceRequest" r
           WHERE r."id"=p_request_id AND r."tenantId"=p_tenant_id
             AND r."subtotal"::numeric = p_base_amount::numeric)) THEN
    RAISE EXCEPTION 'BE08_COMMISSION_BASE_MISMATCH' USING ERRCODE = '22023';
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
    "commissionPolicyId", "commissionBaseAmount", "commissionRateBps",
    "commissionBaseKind", "commissionApprovedAt",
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
    v_policy."id", p_base_amount, v_policy."rateBps",
    v_policy."commissionBase", v_policy.approved_at,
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
      i."amount",
      i."commissionPolicyId", i."commissionBaseAmount", i."commissionRateBps",
      i."commissionBaseKind", i."commissionApprovedAt"
    INTO
      v_id,
      v_request_id,
      v_country_code,
      v_currency,
      v_amount,
      v_policy_id, v_base_amount, v_rate_bps,
      v_base_kind, v_approved_at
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
       OR v_policy_id IS DISTINCT FROM v_policy."id"
       OR v_base_amount IS DISTINCT FROM p_base_amount
       OR v_rate_bps IS DISTINCT FROM v_policy."rateBps"
       OR v_base_kind IS DISTINCT FROM v_policy."commissionBase"
       OR v_approved_at IS DISTINCT FROM v_policy.approved_at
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
  public."marketplaceCreateOrReusePaymentIntentPolicyBoundDraft"(
    text, text, text, text, text, text, bigint, text, bigint
  )
FROM PUBLIC;

-- No GRANT EXECUTE. Original seven-argument function remains unchanged.
-- No ALTER OWNER.
-- No API route.
-- No provider verification.
-- No ledger posting.
-- No financial activation.
