-- REVIEW ONLY: buyer TEST provider-attempt custody; not a migration.
-- Precondition: reviewed marketplaceBuyerCreateTestIntentReview() installed in the
-- same restricted database context with an independently reviewed NOLOGIN owner.
-- DO NOT install in production or grant to the application login.
CREATE FUNCTION public."marketplaceBuyerReserveTestAttemptReview"(
 p_intent_id text, p_attempt_id text, p_reference text, p_buyer_id text,
 p_session_id text, p_order_id text, p_idempotency_key text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $body$
DECLARE
 v_intent jsonb;
 v_existing record;
 v_intent_id text;
 v_tenant text;
 v_amount bigint;
 v_currency text;
 v_customer_email text;
 v_created boolean := false;
BEGIN
 IF p_attempt_id IS NULL OR p_attempt_id !~ '^[A-Za-z0-9_-]{12,100}$'
    OR p_reference IS NULL OR p_reference !~ '^[A-Za-z0-9_-]{12,100}$'
 THEN RAISE EXCEPTION 'BUYER_ATTEMPT_BAD_REFERENCE' USING ERRCODE='22023'; END IF;
 -- The protected function locks a current, active session, buyer-owned order,
 -- and an approved policy before creating/reusing an exact-money intent.
 v_intent := public."marketplaceBuyerCreateTestIntentReview"(
   p_intent_id,p_buyer_id,p_session_id,p_order_id,p_idempotency_key);
 IF v_intent IS NULL OR v_intent->>'buyerId' IS DISTINCT FROM p_buyer_id
    OR v_intent->>'orderId' IS DISTINCT FROM p_order_id
    OR v_intent->>'currency' <> 'RWF'
    OR v_intent->>'commissionRateBps' <> '500'
    OR v_intent->>'stockReserved' <> 'true'
    OR v_intent->>'providerCheckoutAuthorized' <> 'false'
    OR v_intent->>'financialPostingAuthorized' <> 'false'
 THEN RAISE EXCEPTION 'BUYER_ATTEMPT_BAD_INTENT' USING ERRCODE='42501'; END IF;
 v_intent_id := v_intent->>'intentId';
 v_tenant := v_intent->>'tenantId';
 v_amount := (v_intent->>'amount')::bigint;
 v_currency := v_intent->>'currency';
 IF v_amount <= 0 THEN RAISE EXCEPTION 'BUYER_ATTEMPT_BAD_AMOUNT' USING ERRCODE='22023'; END IF;
 -- The buyer must have a usable email for the independently issued TEST checkout.
 SELECT c."email" INTO v_customer_email
 FROM public."MarketplaceCustomer" c WHERE c."id"=p_buyer_id FOR SHARE;
 IF NOT FOUND OR v_customer_email IS NULL
    OR v_customer_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
 THEN RAISE EXCEPTION 'BUYER_ATTEMPT_CUSTOMER_EMAIL_REQUIRED' USING ERRCODE='42501'; END IF;
 -- Re-entrant calls are serialized by the locked order inside the intent
 -- function. Reject any other attempt for this intent, not just duplicate refs.
 SELECT a."id",a."checkoutReference",a."amount",a."currency",a."status",a."provider"
 INTO v_existing FROM public."MarketplacePaymentAttempt" a
 WHERE a."tenantId"=v_tenant AND a."intentId"=v_intent_id FOR UPDATE;
 IF FOUND THEN
   IF v_existing."id" <> p_attempt_id
      OR v_existing."checkoutReference" <> p_reference
      OR v_existing."amount" <> v_amount
      OR v_existing."currency" <> v_currency
      OR v_existing."provider" <> 'FLUTTERWAVE'
      OR v_existing."status" NOT IN ('CREATED','PENDING')
   THEN RAISE EXCEPTION 'BUYER_ATTEMPT_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505'; END IF;
 ELSE
   INSERT INTO public."MarketplacePaymentAttempt" (
     "id","tenantId","intentId","provider","checkoutReference","amount","currency","status"
   ) VALUES (p_attempt_id,v_tenant,v_intent_id,'FLUTTERWAVE',p_reference,v_amount,v_currency,'CREATED');
   v_created := true;
 END IF;
 -- Atomic state transitions are constrained by existing transition triggers.
 -- The function must return successfully and the caller must finish its
 -- autocommit query before any TEST provider request starts.
 UPDATE public."MarketplacePaymentIntent"
 SET "status"='PROCESSING', "updatedAt"=transaction_timestamp()
 WHERE "id"=v_intent_id AND "tenantId"=v_tenant AND "status"='CREATED';
 UPDATE public."MarketplacePaymentAttempt"
 SET "status"='PENDING'
 WHERE "id"=p_attempt_id AND "tenantId"=v_tenant AND "status"='CREATED';
 IF NOT EXISTS (
   SELECT 1 FROM public."MarketplacePaymentIntent" i
   JOIN public."MarketplacePaymentAttempt" a
   ON a."intentId"=i."id" AND a."tenantId"=i."tenantId"
   WHERE i."id"=v_intent_id AND i."tenantId"=v_tenant
   AND i."status"='PROCESSING' AND a."id"=p_attempt_id
   AND a."status"='PENDING'
 ) THEN RAISE EXCEPTION 'BUYER_ATTEMPT_NOT_PENDING' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object(
   'intentId',v_intent_id,'attemptId',p_attempt_id,'reference',p_reference,
   'buyerId',p_buyer_id,'orderId',p_order_id,'tenantId',v_tenant,
   'currency',v_currency,'amount',v_amount::text,'provider','FLUTTERWAVE',
   'attemptCreated',v_created,'status','PENDING',
   'intentStatus','PROCESSING','checkoutAuthorized',true,
   'authority','RESTRICTED_POSTGRES_BUYER_CHECKOUT',
   'buyerAuthorized',true,'sessionRevalidatedUnderLock',true,
   'policySnapshotApproved',true,'stockReserved',true,
   'durable',true,'financialOperationsEnabled',false,
   'countryCode','RW','collectionMode','PLATFORM_COLLECTED',
   'split',NULL,'subaccounts',NULL,
   'customer',jsonb_build_object('email',v_customer_email),
   'paymentVerified',false,
   'ledgerPosted',false,'postingAuthorized',false,
   'releaseAuthorized',false,'payoutAuthorized',false);
END;
$body$;
REVOKE ALL ON FUNCTION public."marketplaceBuyerReserveTestAttemptReview"(
 text,text,text,text,text,text,text) FROM PUBLIC;
-- No role grants, migrations, feature flags, or payment execution.
