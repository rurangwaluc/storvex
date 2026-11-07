-- WEB-04 REVIEW PROPOSAL ONLY: DO NOT INSTALL IN PRODUCTION.
-- Requires an independently approved, NOLOGIN, least-privilege SECURITY DEFINER
-- owner; never grant direct payment/refund table SELECT to the application role.
-- Function creation, ownership, EXECUTE grants and rollback are separate approval gates.
CREATE FUNCTION public."marketplaceBuyerRefundProgressByTrackingToken"(p_token text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = pg_catalog, pg_temp
AS $web04$
DECLARE
  v_order record;
  v_intent record;
  v_tx record;
  v_attempt record;
  v_refund record;
  v_count bigint;
BEGIN
  IF p_token IS NULL OR length(p_token) < 20 OR length(p_token) > 240
     OR p_token !~ '^[A-Za-z0-9_-]+$' THEN RETURN 'UNAVAILABLE'; END IF;
  SELECT r.id, r."tenantId", r.currency INTO v_order
    FROM public."MarketplaceRequest" r WHERE r."trackingToken" = p_token;
  IF NOT FOUND OR v_order.currency !~ '^[A-Z]{3}$' THEN RETURN 'UNAVAILABLE'; END IF;
  SELECT count(*) INTO v_count FROM public."MarketplacePaymentIntent" i
    WHERE i."requestId" = v_order.id AND i."tenantId" = v_order."tenantId";
  IF v_count <> 1 THEN RETURN 'UNAVAILABLE'; END IF;
  SELECT id, amount, currency, status INTO v_intent
    FROM public."MarketplacePaymentIntent" i
    WHERE i."requestId" = v_order.id AND i."tenantId" = v_order."tenantId";
  IF v_intent.amount <= 0 OR v_intent.currency <> v_order.currency
     OR v_intent.status <> 'PAID' THEN RETURN 'UNAVAILABLE'; END IF;
  SELECT count(*) INTO v_count FROM public."MarketplaceVerifiedTransaction" t
    WHERE t."intentId" = v_intent.id AND t."tenantId" = v_order."tenantId";
  IF v_count <> 1 THEN RETURN 'UNAVAILABLE'; END IF;
  SELECT id, "attemptId", provider, "providerTransactionId", amount, currency, "verifiedAt" INTO v_tx
    FROM public."MarketplaceVerifiedTransaction" t
    WHERE t."intentId" = v_intent.id AND t."tenantId" = v_order."tenantId";
  IF v_tx.amount <> v_intent.amount OR v_tx.currency <> v_intent.currency
     OR v_tx."verifiedAt" IS NULL OR v_tx."attemptId" IS NULL
     OR v_tx."providerTransactionId" IS NULL OR v_tx."providerTransactionId" = ''
     THEN RETURN 'UNAVAILABLE'; END IF;
  SELECT a.id, a.status, a."verifiedAt", a.provider,
         a."providerTransactionId", a.amount, a.currency INTO v_attempt
    FROM public."MarketplacePaymentAttempt" a
    WHERE a.id=v_tx."attemptId" AND a."tenantId"=v_order."tenantId"
      AND a."intentId"=v_intent.id;
  IF NOT FOUND OR v_attempt.status <> 'VERIFIED'
     OR v_attempt."verifiedAt" IS NULL
     OR v_attempt.provider IS DISTINCT FROM v_tx.provider
     OR v_attempt."providerTransactionId" IS DISTINCT FROM v_tx."providerTransactionId"
     OR v_attempt.amount <> v_intent.amount OR v_attempt.currency <> v_intent.currency
     THEN RETURN 'UNAVAILABLE'; END IF;
  SELECT count(*) INTO v_count FROM public."MarketplaceRefund" f
    WHERE f."tenantId" = v_order."tenantId" AND f."transactionId" = v_tx.id;
  -- Conflicting/multiple refund records need reconciled authoritative handling.
  IF v_count > 1 THEN RETURN 'UNAVAILABLE'; END IF;
  IF v_count = 0 THEN RETURN 'NONE_RECORDED'; END IF;
  SELECT f.status, f.amount, f.currency, f."completedAt"
    INTO v_refund FROM public."MarketplaceRefund" f
    WHERE f."tenantId" = v_order."tenantId" AND f."transactionId" = v_tx.id;
  IF v_refund.amount <= 0 OR v_refund.amount > v_tx.amount
    OR v_refund.currency <> v_tx.currency THEN RETURN 'UNAVAILABLE'; END IF;
  CASE v_refund.status
    WHEN 'REQUESTED' THEN RETURN 'REQUESTED';
    WHEN 'PROCESSING' THEN RETURN 'PROCESSING';
    WHEN 'SUCCEEDED' THEN
      IF v_refund."completedAt" IS NOT NULL THEN RETURN 'SUCCEEDED'; END IF;
      RETURN 'UNAVAILABLE';
    WHEN 'FAILED' THEN RETURN 'FAILED';
    WHEN 'CANCELLED' THEN RETURN 'CANCELLED';
    ELSE RETURN 'UNAVAILABLE';
  END CASE;
EXCEPTION WHEN OTHERS THEN
  RETURN 'UNAVAILABLE';
END;
$web04$;
REVOKE ALL ON FUNCTION public."marketplaceBuyerRefundProgressByTrackingToken"(text) FROM PUBLIC;
