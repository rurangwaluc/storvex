-- STORVEX BUYER / protected payment intent -- review only.
-- No GRANT, no production migration, no route activation.
-- Must run in a rollback-only PostgreSQL transaction until approval.
-- This SECURITY DEFINER function must be owned by an independently reviewed
-- NOLOGIN role with only the necessary SELECT/INSERT/UPDATE privileges.
CREATE FUNCTION public."marketplaceBuyerCreateTestIntentReview"(
 p_intent_id text, p_buyer_id text, p_session_id text,
 p_order_id text, p_idempotency_key text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog AS $body$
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
 -- Exact integral commission required for zero-decimal RWF.
 IF mod(v_base*500,10000)<>0
 THEN RAISE EXCEPTION 'BUYER_PAYMENT_COMMISSION_NOT_EXACT' USING ERRCODE='22023'; END IF;
 -- Lock approved effective policy; never accept rate/base from browser.
 SELECT p."id",p."rateBps",p."commissionBase",p."approvedAt" INTO v_policy
 FROM public."MarketplaceCommissionPolicy" p
 WHERE p."tenantId"=v_order."tenantId" AND p."countryCode"='RW'
   AND p."currency"='RWF' AND p."rateBps"=500
   AND p."commissionBase"='ITEM_SUBTOTAL' AND p."status"='APPROVED'
   AND p."approvedAt" IS NOT NULL AND p."approvedByPlatformUserId" IS NOT NULL
   AND p."cancelledAt" IS NULL
   AND (p."effectiveFrom" IS NULL OR p."effectiveFrom" <= transaction_timestamp())
 ORDER BY p."version" DESC LIMIT 1 FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'BUYER_PAYMENT_POLICY_UNAPPROVED' USING ERRCODE='42501'; END IF;
 -- Existing unique tenant/idempotency index serializes concurrent duplicate attempts.
 INSERT INTO public."MarketplacePaymentIntent" (
 "id","tenantId","requestId","idempotencyKey","countryCode","currency",
 "amount","status","commissionPolicyId","commissionBaseAmount","commissionRateBps",
 "commissionBaseKind","commissionApprovedAt"
 ) VALUES (p_intent_id,v_order."tenantId",p_order_id,p_idempotency_key,'RW','RWF',
   v_amount,'CREATED',v_policy."id",v_base,500,'ITEM_SUBTOTAL',v_policy."approvedAt")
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
   OR v_intent."commissionBaseAmount" <> v_base OR v_intent."commissionRateBps" <> 500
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
   'commissionRateBps',500,'stockReserved',true,'providerCheckoutAuthorized',false,
   'financialPostingAuthorized',false,'paymentVerified',false);
END;
$body$;
REVOKE ALL ON FUNCTION public."marketplaceBuyerCreateTestIntentReview"(text,text,text,text,text) FROM PUBLIC;
-- Deliberately no GRANT EXECUTE and no owner change.
