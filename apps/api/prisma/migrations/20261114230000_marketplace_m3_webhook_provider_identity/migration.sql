-- STORVEX M3: signed webhook provider identity -> committed attempt binding.
-- STAGING / ISOLATED ACCEPTANCE ONLY. This does not verify payment, post a
-- ledger entry, authorize a payout, or trust webhook amount/status/currency.
BEGIN;

DO $pre$
BEGIN
  IF current_database() NOT LIKE 'storvex_m3_accept_%' THEN
    RAISE EXCEPTION 'M3_ISOLATED_ACCEPTANCE_DB_REQUIRED';
  END IF;
  IF to_regprocedure('public."marketplaceM3ReadWebhookQueueCandidate"(text)') IS NULL OR
     to_regclass('public."MarketplacePaymentAttempt"') IS NULL OR
     to_regclass('public."MarketplaceWeb05VerificationTask"') IS NULL THEN
    RAISE EXCEPTION 'M3_WEBHOOK_QUEUE_CONTRACT_REQUIRED';
  END IF;
  IF to_regprocedure('public."marketplaceM3BindWebhookQueueCandidate"(text,bigint)') IS NOT NULL THEN
    RAISE EXCEPTION 'M3_WEBHOOK_BINDER_ALREADY_INSTALLED';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='storvex_marketplace_m3_webhook_owner'
      AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls) OR
     NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='storvex_marketplace_m3_webhook_reader'
      AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls) THEN
    RAISE EXCEPTION 'M3_RESTRICTED_WEBHOOK_ROLES_REQUIRED';
  END IF;
END $pre$;

-- The function owner may change only the provider ID column. The HTTP runtime
-- role still has no direct table UPDATE privilege.
GRANT UPDATE ("providerTransactionId") ON public."MarketplacePaymentAttempt"
  TO storvex_marketplace_m3_webhook_owner;

DO $policy$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname='MarketplacePaymentAttempt'
        AND c.relrowsecurity) THEN
    CREATE POLICY m3_webhook_bind_provider_identity
      ON public."MarketplacePaymentAttempt"
      FOR UPDATE TO storvex_marketplace_m3_webhook_owner
      USING (provider='FLUTTERWAVE' AND currency='RWF' AND status='PENDING')
      WITH CHECK (provider='FLUTTERWAVE' AND currency='RWF' AND status='PENDING');
  END IF;
END $policy$;

CREATE FUNCTION public."marketplaceM3BindWebhookQueueCandidate"(
  p_reference text, p_provider_transaction_id bigint
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog
AS $body$
DECLARE v record;
BEGIN
  IF p_reference IS NULL OR p_reference !~ '^[A-Za-z0-9_-]{12,100}$' OR
     p_provider_transaction_id IS NULL OR p_provider_transaction_id <= 0 THEN
    RETURN NULL;
  END IF;

  -- Lock the exact committed attempt and derive all tenant/order identity from
  -- relational records. Webhook amount, status, currency and tenant are unused.
  SELECT a.id, a."tenantId", a."checkoutReference", a.provider, a.currency,
         a.status, a."providerTransactionId", i."requestId"
  INTO v
  FROM public."MarketplacePaymentAttempt" a
  JOIN public."MarketplacePaymentIntent" i
    ON i.id=a."intentId" AND i."tenantId"=a."tenantId"
  JOIN public."MarketplaceRequest" o
    ON o.id=i."requestId" AND o."tenantId"=a."tenantId"
  WHERE a."checkoutReference"=p_reference
    AND a.status='PENDING' AND a.provider='FLUTTERWAVE' AND a.currency='RWF'
    AND i.status='PROCESSING' AND i.currency='RWF' AND i."countryCode"='RW'
    AND o.status='CONFIRMED'
  FOR UPDATE OF a;
  IF NOT FOUND THEN RETURN NULL; END IF;

  -- Preserve the existing stock-reservation gate from the committed-attempt
  -- reader. Every line must remain fully and exclusively tenant-reserved.
  IF NOT EXISTS(SELECT 1 FROM public."MarketplaceRequestItem" item
     WHERE item."requestId"=v."requestId") OR EXISTS(
     SELECT 1 FROM public."MarketplaceRequestItem" item
     WHERE item."requestId"=v."requestId" AND NOT EXISTS(
       SELECT 1 FROM public."MarketplaceRequestReservation" res
       WHERE res."requestId"=item."requestId" AND res."requestItemId"=item.id
         AND res."tenantId"=v."tenantId" AND res."productId"=item."productId"
         AND res."releasedAt" IS NULL AND res."completedAt" IS NULL
       GROUP BY res."requestItemId" HAVING sum(res.quantity)=item.quantity
     )) THEN RETURN NULL; END IF;

  -- First authenticated binding wins forever. Same-ID replay is idempotent;
  -- a cross-reference/provider-ID replay is denied by both this comparison and
  -- the existing unique(provider, providerTransactionId) index.
  IF v."providerTransactionId" IS NULL THEN
    UPDATE public."MarketplacePaymentAttempt"
      SET "providerTransactionId"=p_provider_transaction_id::text
      WHERE id=v.id AND "tenantId"=v."tenantId"
        AND "providerTransactionId" IS NULL;
    v."providerTransactionId":=p_provider_transaction_id::text;
  ELSIF v."providerTransactionId" IS DISTINCT FROM p_provider_transaction_id::text THEN
    RETURN NULL;
  END IF;

  -- Queue eligibility is independently rechecked by the M3 WEB-05 enqueue
  -- function. Keeping binding separate makes a queue outage safely recoverable:
  -- a same-ID webhook replay may retry admission without changing identity.
  RETURN jsonb_build_object(
    'source','RESTRICTED_POSTGRES_COMMITTED_ATTEMPT',
    'reference',v."checkoutReference",'tenantId',v."tenantId",'recordId',v.id,
    'provider','FLUTTERWAVE','providerTransactionId',p_provider_transaction_id::text,
    'currency','RWF','status','PENDING','tenantOwned',true,'stockReserved',true,
    'financialOperationsEnabled',false,'payoutAuthorized',false);
EXCEPTION
  WHEN unique_violation THEN RETURN NULL;
END $body$;

REVOKE ALL ON FUNCTION public."marketplaceM3BindWebhookQueueCandidate"(text,bigint) FROM PUBLIC;
ALTER FUNCTION public."marketplaceM3BindWebhookQueueCandidate"(text,bigint)
  OWNER TO storvex_marketplace_m3_webhook_owner;
GRANT EXECUTE ON FUNCTION public."marketplaceM3BindWebhookQueueCandidate"(text,bigint)
  TO storvex_marketplace_m3_webhook_reader;

DO $accept$
BEGIN
  IF has_table_privilege('storvex_marketplace_m3_webhook_reader',
       'public."MarketplacePaymentAttempt"','UPDATE') OR
     NOT has_function_privilege('storvex_marketplace_m3_webhook_reader',
       'public."marketplaceM3BindWebhookQueueCandidate"(text,bigint)','EXECUTE') THEN
    RAISE EXCEPTION 'M3_WEBHOOK_BINDER_PRIVILEGE_INVALID';
  END IF;
END $accept$;

COMMIT;
