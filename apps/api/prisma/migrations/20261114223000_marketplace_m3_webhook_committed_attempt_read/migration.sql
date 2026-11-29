-- STORVEX M3: read-only WEB-05 webhook queue candidate boundary.
-- STAGING ONLY. Do NOT activate until isolated PostgreSQL acceptance and
-- separately provisioned, least-privileged producer/reader logins.
-- No financial authority, no direct wallet/ledger/payment writes.
BEGIN;
DO $pre$
BEGIN
  IF current_database() NOT LIKE 'storvex_m3_accept_%' THEN
    RAISE EXCEPTION 'M3_ISOLATED_ACCEPTANCE_DB_REQUIRED';
  END IF;
  IF to_regprocedure('public."marketplaceWeb05LoadExpected"(text,text,text)') IS NULL OR
     to_regclass('public."MarketplacePaymentAttempt"') IS NULL OR
     to_regclass('public."MarketplacePaymentIntent"') IS NULL OR
     to_regclass('public."MarketplaceRequest"') IS NULL OR
     to_regclass('public."MarketplaceRequestItem"') IS NULL OR
     to_regclass('public."MarketplaceRequestReservation"') IS NULL THEN
    RAISE EXCEPTION 'M3_EXISTING_PAYMENT_CONTRACT_REQUIRED';
  END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN
    ('storvex_marketplace_m3_webhook_owner','storvex_marketplace_m3_webhook_reader')) OR
    to_regprocedure('public."marketplaceM3ReadWebhookQueueCandidate"(text)') IS NOT NULL THEN
    RAISE EXCEPTION 'M3_WEBHOOK_READER_ALREADY_INSTALLED';
  END IF;
END $pre$;
CREATE ROLE storvex_marketplace_m3_webhook_owner NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
CREATE ROLE storvex_marketplace_m3_webhook_reader NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO storvex_marketplace_m3_webhook_owner,storvex_marketplace_m3_webhook_reader;
GRANT SELECT ON public."MarketplacePaymentAttempt",public."MarketplacePaymentIntent",
 public."MarketplaceRequest",public."MarketplaceRequestItem",public."MarketplaceRequestReservation"
 TO storvex_marketplace_m3_webhook_owner;
GRANT EXECUTE ON FUNCTION public."marketplaceWeb05LoadExpected"(text,text,text)
 TO storvex_marketplace_m3_webhook_owner;
-- RLS only for the NOLOGIN function owner; runtime reader gets no table access.
DO $policies$
DECLARE rel text;
BEGIN
  FOREACH rel IN ARRAY ARRAY['MarketplacePaymentAttempt','MarketplacePaymentIntent',
    'MarketplaceRequest','MarketplaceRequestItem','MarketplaceRequestReservation'] LOOP
    IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid
       WHERE n.nspname='public' AND c.relname=rel AND c.relrowsecurity) THEN
       EXECUTE format('CREATE POLICY m3_webhook_read_only ON public.%I FOR SELECT TO storvex_marketplace_m3_webhook_owner USING (true)', rel);
    END IF;
  END LOOP;
END $policies$;
CREATE FUNCTION public."marketplaceM3ReadWebhookQueueCandidate"(p_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog
AS $body$
DECLARE v record; expected jsonb;
BEGIN
  IF p_reference IS NULL OR p_reference !~ '^[A-Za-z0-9_-]{12,100}$'
    THEN RETURN NULL; END IF;
  -- Reference is unique. Tenant is resolved from committed relational records.
  SELECT a.id, a."tenantId", a."checkoutReference", a.provider, a.currency,
         a.status, i."requestId"
  INTO v
  FROM public."MarketplacePaymentAttempt" a
  JOIN public."MarketplacePaymentIntent" i
    ON i.id=a."intentId" AND i."tenantId"=a."tenantId"
  JOIN public."MarketplaceRequest" o
    ON o.id=i."requestId" AND o."tenantId"=a."tenantId"
  WHERE a."checkoutReference"=p_reference
    AND a.status='PENDING' AND a.provider='FLUTTERWAVE' AND a.currency='RWF'
    AND i.status='PROCESSING' AND i.currency='RWF' AND i."countryCode"='RW'
    AND o.status='CONFIRMED';
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- Every order line must still be fully reserved; zero-line orders denied.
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
  -- WEB-05 independently decides if this record ID is an eligible custody
  -- task. If the existing loader does not accept payment attempt IDs,
  -- return NULL: never fabricate or substitute a different record identity.
  expected := public."marketplaceWeb05LoadExpected"('PAYMENT',v."tenantId",v.id);
  IF expected IS NULL OR expected->>'tenantId' IS DISTINCT FROM v."tenantId" OR
     expected->>'recordId' IS DISTINCT FROM v.id OR
     expected->>'kind' IS DISTINCT FROM 'PAYMENT' OR
     expected->>'status' IS DISTINCT FROM 'AWAITING_PROVIDER_CHECK' THEN
       RETURN NULL;
  END IF;
  RETURN jsonb_build_object(
    'source','RESTRICTED_POSTGRES_COMMITTED_ATTEMPT',
    'reference',v."checkoutReference",'tenantId',v."tenantId",
    'recordId',v.id,'provider','FLUTTERWAVE','currency','RWF','status','PENDING',
    'tenantOwned',true,'stockReserved',true,
    'financialOperationsEnabled',false,'payoutAuthorized',false);
EXCEPTION WHEN OTHERS THEN
  -- No internal SQL errors or hidden order/tenant information escape the reader.
  RETURN NULL;
END $body$;
REVOKE ALL ON FUNCTION public."marketplaceM3ReadWebhookQueueCandidate"(text) FROM PUBLIC;
ALTER FUNCTION public."marketplaceM3ReadWebhookQueueCandidate"(text)
 OWNER TO storvex_marketplace_m3_webhook_owner;
GRANT EXECUTE ON FUNCTION public."marketplaceM3ReadWebhookQueueCandidate"(text)
 TO storvex_marketplace_m3_webhook_reader;
COMMIT;
