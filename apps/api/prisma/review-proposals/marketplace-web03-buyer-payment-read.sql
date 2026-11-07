-- STORVEX WEB-03: REVIEW ONLY. NOT a production migration.
-- Apply only to a disposable PostgreSQL test DB until a DBA separately approves
-- the non-login function owner, its BYPASSRLS attribute, and app-role EXECUTE.
-- Required: a separately created NOLOGIN BYPASSRLS role with SELECT on
-- MarketplaceRequest, MarketplacePaymentIntent, MarketplacePaymentAttempt,
-- MarketplaceVerifiedTransaction, MarketplaceRefund, and no write privileges.
-- Function owner and app role grants are installed by the acceptance harness.
CREATE FUNCTION public."marketplaceBuyerPaymentStatusByTrackingToken"(p_token text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = pg_catalog, pg_temp
AS $web03$
DECLARE
  v_order record;
  v_intent record;
  v_tx record;
  v_attempt record;
  v_count bigint;
BEGIN
  -- A tracking token is a bearer secret, already validated by the public
  -- order tracking service. Never accept tenant or payment IDs from callers.
  IF p_token IS NULL OR length(p_token) < 20 OR length(p_token) > 240
     OR p_token !~ '^[A-Za-z0-9_-]+$' THEN
    RETURN 'UNAVAILABLE';
  END IF;

  SELECT r.id, r."tenantId", r.currency
  INTO v_order
  FROM public."MarketplaceRequest" r
  WHERE r."trackingToken" = p_token;
  IF NOT FOUND OR v_order.currency !~ '^[A-Z]{3}$' THEN
    RETURN 'UNAVAILABLE';
  END IF;

  SELECT count(*) INTO v_count
  FROM public."MarketplacePaymentIntent" i
  WHERE i."tenantId" = v_order."tenantId" AND i."requestId" = v_order.id;
  IF v_count <> 1 THEN RETURN 'UNAVAILABLE'; END IF;

  SELECT i.id, i."tenantId", i."requestId", i.amount, i.currency, i.status
  INTO v_intent
  FROM public."MarketplacePaymentIntent" i
  WHERE i."tenantId" = v_order."tenantId" AND i."requestId" = v_order.id;
  IF v_intent.amount <= 0 OR v_intent.currency <> v_order.currency THEN
    RETURN 'UNAVAILABLE';
  END IF;

  SELECT count(*) INTO v_count
  FROM public."MarketplaceVerifiedTransaction" t
  WHERE t."tenantId" = v_order."tenantId" AND t."intentId" = v_intent.id;
  IF v_count > 1 THEN RETURN 'UNAVAILABLE'; END IF;

  IF v_count = 1 THEN
    IF v_intent.status <> 'PAID' THEN RETURN 'UNAVAILABLE'; END IF;
    SELECT t.id, t."attemptId", t.provider, t."providerTransactionId",
           t.amount, t.currency, t."verifiedAt"
    INTO v_tx
    FROM public."MarketplaceVerifiedTransaction" t
    WHERE t."tenantId" = v_order."tenantId" AND t."intentId" = v_intent.id;
    IF v_tx.amount <> v_intent.amount OR v_tx.currency <> v_intent.currency
       OR v_tx."verifiedAt" IS NULL OR v_tx."providerTransactionId" = ''
       OR v_tx."attemptId" IS NULL THEN RETURN 'UNAVAILABLE'; END IF;

    SELECT a.id, a.status, a."verifiedAt", a.provider,
           a."providerTransactionId", a.amount, a.currency
    INTO v_attempt
    FROM public."MarketplacePaymentAttempt" a
    WHERE a.id = v_tx."attemptId" AND a."tenantId" = v_order."tenantId"
      AND a."intentId" = v_intent.id;
    IF NOT FOUND OR v_attempt.status <> 'VERIFIED'
       OR v_attempt."verifiedAt" IS NULL
       OR v_attempt.provider IS DISTINCT FROM v_tx.provider
       OR v_attempt."providerTransactionId" IS DISTINCT FROM v_tx."providerTransactionId"
       OR v_attempt.amount <> v_intent.amount
       OR v_attempt.currency <> v_intent.currency THEN
      RETURN 'UNAVAILABLE';
    END IF;

    -- Any existing refund/dispute record blocks unconditional paid status.
    IF EXISTS (
      SELECT 1 FROM public."MarketplaceRefund" f
      WHERE f."tenantId" = v_order."tenantId" AND f."transactionId" = v_tx.id
    ) THEN RETURN 'UNAVAILABLE'; END IF;
    RETURN 'SUCCESS';
  END IF;

  CASE v_intent.status
    WHEN 'CREATED' THEN RETURN 'PENDING';
    WHEN 'PROCESSING' THEN RETURN 'PENDING';
    WHEN 'FAILED' THEN RETURN 'FAILED';
    WHEN 'EXPIRED' THEN RETURN 'FAILED';
    WHEN 'CANCELLED' THEN RETURN 'CANCELLED';
    ELSE RETURN 'UNAVAILABLE';
  END CASE;
EXCEPTION WHEN OTHERS THEN
  -- Financial internals are never returned to the public application.
  RETURN 'UNAVAILABLE';
END;
$web03$;
REVOKE ALL ON FUNCTION public."marketplaceBuyerPaymentStatusByTrackingToken"(text) FROM PUBLIC;
