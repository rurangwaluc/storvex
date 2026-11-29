-- STORVEX M3 / Approved marketplace commission
-- Enforce 300 basis points on ITEM_SUBTOTAL.
-- No historical commission-policy or payment-row changes.
-- Preserve existing authorization and custody functions.

CREATE OR REPLACE FUNCTION public."marketplaceBuyerCreateTestIntentReview"(p_intent_id text, p_buyer_id text, p_session_id text, p_order_id text, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
 v_customer record; v_session record; v_order record; v_policy record;
 v_intent record; v_amount bigint; v_base bigint; v_created boolean;
BEGIN
 IF p_intent_id IS NULL OR p_intent_id !~ '^[a-zA-Z0-9_-]{12,100}$'
   OR p_buyer_id IS NULL OR p_buyer_id = '' OR p_session_id IS NULL OR p_session_id = ''
   OR p_order_id IS NULL OR p_order_id = ''
   OR p_idempotency_key IS NULL OR p_idempotency_key !~ '^[a-zA-Z0-9_-]{12,160}$'
 THEN RAISE EXCEPTION 'BUYER_PAYMENT_INVALID_INPUT' USING ERRCODE='22023'; END IF;
 -- Serialize session revocation and checkout initiation under transaction lock.
 SELECT s."id",s."customerId",s."isRevoked",s."expiresAt" INTO v_session
 FROM public."MarketplaceCustomerSession" s WHERE s."id"=p_session_id FOR UPDATE;
 IF NOT FOUND OR v_session."customerId" IS DISTINCT FROM p_buyer_id
    OR v_session."isRevoked" IS DISTINCT FROM false
    OR v_session."expiresAt" <= transaction_timestamp()
 THEN RAISE EXCEPTION 'BUYER_PAYMENT_SESSION_DENIED' USING ERRCODE='42501'; END IF;
 SELECT c."id",c."status",c."email",c."countryCode" INTO v_customer
 FROM public."MarketplaceCustomer" c WHERE c."id"=p_buyer_id FOR SHARE;
 IF NOT FOUND OR v_customer."status"::text <> 'ACTIVE'
 THEN RAISE EXCEPTION 'BUYER_PAYMENT_CUSTOMER_DENIED' USING ERRCODE='42501'; END IF;
 -- No tenant ID is accepted from caller; it derives from the owned order.
 SELECT r."id",r."tenantId",r."marketplaceCustomerId",r."status",r."currency",
        r."total",r."subtotal",r."deliveryFee" INTO v_order
 FROM public."MarketplaceRequest" r WHERE r."id"=p_order_id FOR UPDATE;
 IF NOT FOUND OR v_order."marketplaceCustomerId" IS DISTINCT FROM p_buyer_id
    OR v_order."status"::text NOT IN ('REQUESTED','CONFIRMED') OR v_order."currency" <> 'RWF'
    OR v_customer."countryCode" <> 'RW'
 THEN RAISE EXCEPTION 'BUYER_PAYMENT_ORDER_DENIED' USING ERRCODE='42501'; END IF;
 -- Legacy order Float fields must not be silently rounded to financial BIGINT.
 IF NOT (v_order."total"::numeric > 0 AND v_order."total"::numeric = trunc(v_order."total"::numeric)
        AND v_order."subtotal"::numeric >= 0
        AND v_order."subtotal"::numeric = trunc(v_order."subtotal"::numeric)
        AND v_order."deliveryFee"::numeric >= 0
        AND v_order."deliveryFee"::numeric = trunc(v_order."deliveryFee"::numeric)
        AND v_order."total"::numeric = v_order."subtotal"::numeric + v_order."deliveryFee"::numeric)
    OR v_order."total"::numeric > 9007199254740991
 THEN RAISE EXCEPTION 'BUYER_PAYMENT_AMOUNT_NOT_EXACT' USING ERRCODE='22023'; END IF;
 v_amount := v_order."total"::bigint;
 v_base := v_order."subtotal"::bigint;
 -- Stock custody: serialize active reservation changes before creating intent.
 -- Every ordered line must have an exact, active, tenant-scoped reservation.
 -- A request with zero lines is never eligible for payment.
 PERFORM 1 FROM public."MarketplaceRequestItem" li
 WHERE li."requestId"=p_order_id FOR SHARE;
 PERFORM 1 FROM public."MarketplaceRequestReservation" rr
 WHERE rr."requestId"=p_order_id AND rr."tenantId"=v_order."tenantId"
 FOR SHARE;
 IF NOT EXISTS (SELECT 1 FROM public."MarketplaceRequestItem" li
                WHERE li."requestId"=p_order_id)
    OR EXISTS (
      SELECT 1 FROM public."MarketplaceRequestItem" li
      LEFT JOIN LATERAL (
        SELECT coalesce(sum(rr."quantity"),0)::bigint AS qty,
               count(*)::bigint AS n
        FROM public."MarketplaceRequestReservation" rr
        WHERE rr."requestId"=p_order_id
          AND rr."requestItemId"=li."id"
          AND rr."productId"=li."productId"
          AND rr."tenantId"=v_order."tenantId"
          AND rr."releasedAt" IS NULL AND rr."completedAt" IS NULL
      ) active ON true
      WHERE li."requestId"=p_order_id
        AND (li."quantity"<=0 OR active.qty<>li."quantity" OR active.n=0)
    )
    OR EXISTS (
      SELECT 1 FROM public."MarketplaceRequestReservation" rr
      WHERE rr."requestId"=p_order_id
        AND (rr."tenantId" IS DISTINCT FROM v_order."tenantId"
          OR rr."quantity"<=0
          OR rr."releasedAt" IS NOT NULL
          OR rr."completedAt" IS NOT NULL
          OR NOT EXISTS (
            SELECT 1 FROM public."MarketplaceRequestItem" li
            WHERE li."id"=rr."requestItemId"
              AND li."requestId"=p_order_id
              AND li."productId"=rr."productId"))
    )
 THEN RAISE EXCEPTION 'BUYER_PAYMENT_STOCK_NOT_RESERVED' USING ERRCODE='42501'; END IF;
 -- Lock approved effective policy; never accept rate/base from browser.
 SELECT p."id",p."rateBps",p."commissionBase",p."approvedAt" INTO v_policy
 FROM public."MarketplaceCommissionPolicy" p
 WHERE p."tenantId"=v_order."tenantId" AND p."countryCode"='RW'
   AND p."currency"='RWF' AND p."rateBps" = 300
   AND p."commissionBase"='ITEM_SUBTOTAL' AND p."status"='APPROVED'
   AND p."approvedAt" IS NOT NULL AND p."approvedByPlatformUserId" IS NOT NULL
   AND p."cancelledAt" IS NULL
   AND (p."effectiveFrom" IS NULL OR p."effectiveFrom" <= transaction_timestamp())
 ORDER BY p."effectiveFrom" DESC, p."version" DESC LIMIT 1 FOR SHARE;
 IF NOT FOUND THEN
   -- Only when no approved effective tenant exception was selected.
   -- This is an audited, centrally approved PLATFORM policy; tenant ID is
   -- still derived exclusively from the locked buyer order.
   SELECT d."id", d."rateBps", d."commissionBase", d."approvedAt"
     INTO v_policy
   FROM public."marketplacePlatform3PctCheckoutDefaultRead"() AS d;
   IF NOT FOUND THEN RAISE EXCEPTION 'BUYER_PAYMENT_POLICY_UNAPPROVED' USING ERRCODE='42501'; END IF;
 END IF;
 IF v_policy."rateBps" <> 300 THEN RAISE EXCEPTION 'BUYER_PAYMENT_COMMISSION_NOT_EXACT' USING ERRCODE='22023'; END IF;
 -- Existing unique tenant/idempotency index serializes concurrent duplicate attempts.
 INSERT INTO public."MarketplacePaymentIntent" (
 "id","tenantId","requestId","idempotencyKey","countryCode","currency",
 "amount","status","commissionPolicyId","commissionBaseAmount","commissionRateBps",
 "commissionBaseKind","commissionApprovedAt"
 ) VALUES (p_intent_id,v_order."tenantId",p_order_id,p_idempotency_key,'RW','RWF',
   v_amount,'CREATED',v_policy."id",v_base,v_policy."rateBps",'ITEM_SUBTOTAL',v_policy."approvedAt")
 ON CONFLICT ("tenantId","idempotencyKey") DO NOTHING;
 v_created := FOUND;
 SELECT i."id",i."tenantId",i."requestId",i."status",i."amount",i."currency",
        i."commissionPolicyId",i."commissionBaseAmount",i."commissionRateBps",
        i."commissionBaseKind",i."commissionApprovedAt" INTO v_intent
 FROM public."MarketplacePaymentIntent" i
 WHERE i."tenantId"=v_order."tenantId" AND i."idempotencyKey"=p_idempotency_key FOR UPDATE;
 IF NOT FOUND OR v_intent."requestId" IS DISTINCT FROM p_order_id
   OR v_intent."currency" <> 'RWF' OR v_intent."amount" <> v_amount
   OR v_intent."commissionPolicyId" IS DISTINCT FROM v_policy."id"
   OR v_intent."commissionBaseAmount" <> v_base OR v_intent."commissionRateBps" <> v_policy."rateBps"
   OR v_intent."commissionBaseKind" <> 'ITEM_SUBTOTAL'
   OR v_intent."commissionApprovedAt" IS DISTINCT FROM v_policy."approvedAt"
   OR v_intent."status" NOT IN ('CREATED','PROCESSING')
 THEN RAISE EXCEPTION 'BUYER_PAYMENT_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505'; END IF;
 -- A durable payment attempt and provider checkout reference must be handled
 -- by a separately accepted restricted function before any provider call.
 -- This review function does not claim custody or checkout authorization.
 RETURN jsonb_build_object('intentId',v_intent."id",'created',v_created,
   'tenantId',v_order."tenantId",'buyerId',p_buyer_id,'orderId',p_order_id,
   'amount',v_amount::text,'currency','RWF','policyId',v_policy."id",
   'commissionRateBps',v_policy."rateBps",'stockReserved',true,'providerCheckoutAuthorized',false,
   'financialPostingAuthorized',false,'paymentVerified',false);
END;
$function$;

CREATE OR REPLACE FUNCTION public."marketplaceBuyerReserveTestAttemptReview"(p_intent_id text, p_attempt_id text, p_reference text, p_buyer_id text, p_session_id text, p_order_id text, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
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
    OR v_intent->>'commissionRateBps' <> '300'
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
$function$;
