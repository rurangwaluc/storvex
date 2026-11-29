-- STORVEX M6 / COMPLETE RESTRICTED ONLINE CHECKOUT FUNCTIONS
-- REVIEW ONLY: requires deployment-schema clone validation before promotion to prisma/migrations
-- Built from isolated custody definitions; this is not live authorization or provider activation.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';
DO $m6_preflight$
DECLARE missing text;
BEGIN
 IF current_setting('server_version_num')::int < 150000 THEN RAISE EXCEPTION 'M6_REQUIRES_POSTGRES_15'; END IF;
 IF to_regclass('public."MarketplaceRequest"') IS NULL OR
    to_regclass('public."MarketplaceRequestItem"') IS NULL OR
    to_regclass('public."MarketplaceRequestReservation"') IS NULL OR
    to_regclass('public."MarketplacePaymentIntent"') IS NULL OR
    to_regclass('public."MarketplacePaymentAttempt"') IS NULL OR
    to_regclass('public."MarketplaceM6LiveCheckoutCustody"') IS NULL THEN
    RAISE EXCEPTION 'M6_REQUIRED_SCHEMA_MISSING'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_type t JOIN pg_enum e ON e.enumtypid=t.oid
               WHERE t.typname='MarketplaceRequestPaymentMethod' AND e.enumlabel='FLUTTERWAVE_ONLINE') THEN
    RAISE EXCEPTION 'M6_ONLINE_ENUM_MUST_PRECEDE_FUNCTIONS'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='storvex_marketplace_m6_live_checkout_writer' AND NOT rolsuper AND NOT rolcanlogin AND NOT rolbypassrls) OR
    NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='storvex_marketplace_m6_live_custody_reader' AND NOT rolsuper AND NOT rolcanlogin AND NOT rolbypassrls) THEN
    RAISE EXCEPTION 'M6_RESTRICTED_CUSTODIAN_ROLES_MISSING'; END IF;
END $m6_preflight$;
-- STORVEX M6 / REVIEW CANDIDATE ONLY / NOT APPROVED FOR PRODUCTION
-- Extracted from accepted isolated PostgreSQL 15 functions; preserve complete bodies.
-- PROHIBITED: applying without actual target-schema, owner, privileges, grants,
-- RLS, rollback, migration-order and idempotency review.
-- NO automatic execution by this package.
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $m6_preflight$
BEGIN
  IF to_regprocedure('public."marketplaceM6ReserveLiveCheckout"(text,text,text,text,text,text,text)') IS NULL
  OR to_regprocedure('public."marketplaceM6LoadCommittedLiveReservation"(text)') IS NULL
  OR NOT EXISTS(SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid
    WHERE t.typname='MarketplaceRequestPaymentMethod' AND e.enumlabel='FLUTTERWAVE_ONLINE')
  THEN RAISE EXCEPTION 'M6_RELEASE_SCHEMA_NOT_READY'; END IF;
END $m6_preflight$;
CREATE OR REPLACE FUNCTION public."marketplaceM6ReserveLiveCheckout"(p_intent text, p_attempt text, p_reference text, p_buyer text, p_session text, p_order text, p_idempotency text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'on'
AS $function$
DECLARE
 m jsonb; actual public."MarketplaceM6LiveCheckoutCustody"%ROWTYPE;
BEGIN
 IF p_reference IS NULL OR p_reference !~ '^svx_live_[A-Za-z0-9_-]{12,90}$' OR
    p_intent IS NULL OR p_intent !~ '^svx_int_[A-Za-z0-9_-]{12,90}$' OR
    p_attempt IS NULL OR p_attempt !~ '^svx_att_[A-Za-z0-9_-]{12,90}$' OR
    p_buyer IS NULL OR p_buyer='' OR p_order IS NULL OR p_order='' OR
    p_session IS NULL OR length(p_session)<12 OR
    p_idempotency IS NULL OR length(p_idempotency)<12 THEN
    RAISE EXCEPTION 'M6_RESTORE_INVALID_CHECKOUT_IDENTITY' USING ERRCODE='22023'; END IF;
 -- Reuse protected M3 SQL: validates session, buyer/order ownership, stock,
 -- exact RWF arithmetic, approved 300-bps policy and idempotent attempt.
 
 -- Validate the product's authoritative tenant, not just the order/reservation's claimed tenant.
 IF EXISTS (
   SELECT 1 FROM public."MarketplaceRequestItem" li
   JOIN public."MarketplaceRequest" req ON req."id"=li."requestId"
   LEFT JOIN public."Product" product ON product."id"=li."productId"
   WHERE li."requestId"=p_order
     AND (product."id" IS NULL OR product."tenantId" IS DISTINCT FROM req."tenantId")
 ) THEN
   RAISE EXCEPTION 'M6_CROSS_TENANT_PRODUCT_DENIED' USING ERRCODE='42501';
 END IF;
 
 -- CLONE-ONLY PROBE. Assumes stockQty is a gross allocation ceiling;
 -- this assumption MUST be reviewed against the real reservation service.
 DECLARE
   v_stock_product text;
   v_stock_row record;
   v_active_total bigint;
 BEGIN
   FOR v_stock_product IN
     SELECT DISTINCT li."productId" FROM public."MarketplaceRequestItem" li
     WHERE li."requestId"=p_order ORDER BY li."productId"
   LOOP
     -- Serialize competing checkout calls for this product within M6.
     PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('STORVEX_M6_STOCK_PROBE:'||v_stock_product,0));
     SELECT p."tenantId",p."stockQty",p."isActive" INTO v_stock_row
       FROM public."Product" p WHERE p."id"=v_stock_product;
     IF NOT FOUND OR v_stock_row."isActive" IS DISTINCT FROM true THEN
       RAISE EXCEPTION 'M6_STOCK_PRODUCT_UNAVAILABLE' USING ERRCODE='42501';
     END IF;
     SELECT coalesce(sum(rr."quantity"),0)::bigint INTO v_active_total
       FROM public."MarketplaceRequestReservation" rr
       WHERE rr."productId"=v_stock_product
         AND rr."tenantId"=v_stock_row."tenantId"
         AND rr."releasedAt" IS NULL AND rr."completedAt" IS NULL;
     IF v_active_total > v_stock_row."stockQty" OR v_stock_row."stockQty" < 0 THEN
       RAISE EXCEPTION 'M6_STOCK_OVERSUBSCRIBED' USING ERRCODE='42501';
     END IF;
   END LOOP;
 END;
 
 -- M6_ONLINE_SQL_ELIGIBILITY_V1: authoritative, restricted PostgreSQL check.
 -- Never accept an online-method claim, tenant, or reservation from the caller.
 IF NOT EXISTS (
   SELECT 1 FROM public."MarketplaceRequest" r
   WHERE r."id"=p_order AND r."marketplaceCustomerId"=p_buyer
     AND r."paymentMethod"::text='FLUTTERWAVE_ONLINE'
     AND r."status"::text='CONFIRMED' AND r."confirmedAt" IS NOT NULL
     AND r."cancelledAt" IS NULL AND r."completedAt" IS NULL
     AND r."fulfilmentBranchId" IS NOT NULL AND r."currency"='RWF'
 ) THEN
   RAISE EXCEPTION 'M6_ONLINE_ORDER_INELIGIBLE' USING ERRCODE='42501';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM public."MarketplaceRequestItem" li WHERE li."requestId"=p_order)
 OR EXISTS (
   SELECT 1 FROM public."MarketplaceRequestItem" li
   JOIN public."MarketplaceRequest" r ON r."id"=li."requestId"
   LEFT JOIN public."Product" product ON product."id"=li."productId"
   WHERE li."requestId"=p_order AND (
     li."quantity"<=0 OR product."id" IS NULL OR product."tenantId" IS DISTINCT FROM r."tenantId"
     OR li."quantity" IS DISTINCT FROM (
       SELECT COALESCE(sum(rr."quantity"),0)::bigint
       FROM public."MarketplaceRequestReservation" rr
       WHERE rr."requestId"=li."requestId" AND rr."requestItemId"=li."id"
         AND rr."tenantId"=r."tenantId" AND rr."productId"=li."productId"
         AND rr."branchId"=r."fulfilmentBranchId"
         AND rr."releasedAt" IS NULL AND rr."completedAt" IS NULL
     )
   )
 )
 OR EXISTS (
   SELECT 1 FROM public."MarketplaceRequestReservation" rr
   JOIN public."MarketplaceRequest" r ON r."id"=rr."requestId"
   WHERE rr."requestId"=p_order AND (
     rr."tenantId" IS DISTINCT FROM r."tenantId"
     OR rr."branchId" IS DISTINCT FROM r."fulfilmentBranchId"
     OR rr."quantity"<=0 OR rr."releasedAt" IS NOT NULL OR rr."completedAt" IS NOT NULL
     OR NOT EXISTS (
       SELECT 1 FROM public."MarketplaceRequestItem" li
       WHERE li."id"=rr."requestItemId" AND li."requestId"=p_order AND li."productId"=rr."productId"
     )
   )
 ) THEN
   RAISE EXCEPTION 'M6_ONLINE_RESERVATION_INELIGIBLE' USING ERRCODE='42501';
 END IF;
 
 m:=public."marketplaceBuyerReserveTestAttemptReview"(
   p_intent,p_attempt,p_reference,p_buyer,p_session,p_order,p_idempotency);
 IF m IS NULL OR m->>'authority'<>'RESTRICTED_POSTGRES_BUYER_CHECKOUT' OR
    m->>'buyerId' IS DISTINCT FROM p_buyer OR m->>'orderId' IS DISTINCT FROM p_order OR
    m->>'intentId' IS DISTINCT FROM p_intent OR m->>'attemptId' IS DISTINCT FROM p_attempt OR
    m->>'reference' IS DISTINCT FROM p_reference OR m->>'currency'<>'RWF' OR
    m->>'provider'<>'FLUTTERWAVE' OR m->>'countryCode'<>'RW' OR
    m->>'stockReserved'<>'true' OR m->>'policySnapshotApproved'<>'true' OR
    m->>'financialOperationsEnabled'<>'false' OR m->>'postingAuthorized'<>'false' OR
    m->>'payoutAuthorized'<>'false' OR m->>'status'<>'PENDING' OR
    (m->>'amount') !~ '^[1-9][0-9]*$' THEN
    RAISE EXCEPTION 'M6_RESTORE_UNTRUSTED_M3_RECEIPT' USING ERRCODE='42501'; END IF;
 INSERT INTO public."MarketplaceM6LiveCheckoutCustody"(
   "checkoutReference","tenantId","attemptId","intentId","requestId")
 VALUES (p_reference,m->>'tenantId',p_attempt,p_intent,p_order)
 ON CONFLICT ("checkoutReference") DO NOTHING;
 SELECT * INTO actual FROM public."MarketplaceM6LiveCheckoutCustody" c
 WHERE c."checkoutReference"=p_reference;
 IF NOT FOUND OR actual."tenantId" IS DISTINCT FROM m->>'tenantId' OR
    actual."intentId" IS DISTINCT FROM p_intent OR actual."attemptId" IS DISTINCT FROM p_attempt OR
    actual."requestId" IS DISTINCT FROM p_order OR
    actual."custodySource" <> 'RESTRICTED_POSTGRES_LIVE_CHECKOUT_WRITER' THEN
   RAISE EXCEPTION 'M6_RESTORE_CUSTODY_CONFLICT' USING ERRCODE='23505'; END IF;
 -- Non-authorizing receipt; independent committed reader must run AFTER commit.
 RETURN jsonb_build_object('source','RESTRICTED_POSTGRES_LIVE_CHECKOUT_WRITER',
  'buyerId',p_buyer,'orderId',p_order,'intentId',p_intent,'attemptId',p_attempt,
  'reference',p_reference,'tenantId',m->>'tenantId','amount',m->>'amount',
  'currency','RWF','commissionRateBps',300,'stockReserved',true,
  'idempotencyReserved',true,'committed',false,'checkoutAuthorized',false,
  'providerCheckoutAuthorized',false,'postingAuthorized',false,
  'payoutAuthorized',false,'financialReleaseAuthorized',false);
END $function$
;

CREATE OR REPLACE FUNCTION public."marketplaceM6LoadCommittedLiveReservation"(p_reference text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET row_security TO 'on'
AS $function$
DECLARE x record; approved record;
BEGIN
 IF p_reference IS NULL OR p_reference !~ '^svx_live_[A-Za-z0-9_-]{12,90}$' THEN RETURN NULL; END IF;
 SELECT c."checkoutReference" AS reference,c."tenantId",c."intentId",c."attemptId",c."requestId" AS "orderId",
  i."requestId",i."amount",i."commissionBaseAmount",i."commissionPolicyId",i."commissionApprovedAt",i."commissionRateBps",i."commissionBaseKind",i."status" AS intent_status,
  a."status" AS attempt_status,a."provider",a."currency",a."providerTransactionId",
  r."total",r."subtotal",r."deliveryFee",r."marketplaceCustomerId",r."status" AS order_status
 INTO x FROM public."MarketplaceM6LiveCheckoutCustody" c
 JOIN public."MarketplacePaymentIntent" i ON i."id"=c."intentId" AND i."tenantId"=c."tenantId" AND i."requestId"=c."requestId"
 JOIN public."MarketplacePaymentAttempt" a ON a."id"=c."attemptId" AND a."tenantId"=c."tenantId" AND a."intentId"=c."intentId" AND a."checkoutReference"=c."checkoutReference"
 JOIN public."MarketplaceRequest" r ON r."id"=c."requestId" AND r."tenantId"=c."tenantId"
 WHERE c."checkoutReference"=p_reference AND c."custodySource"='RESTRICTED_POSTGRES_LIVE_CHECKOUT_WRITER';
 IF NOT FOUND OR x."currency"<>'RWF' OR x."provider"<>'FLUTTERWAVE' OR
   x.intent_status<>'PROCESSING' OR x.attempt_status<>'PENDING' OR x."providerTransactionId" IS NOT NULL OR
   x."commissionRateBps"<>300 OR x."commissionBaseKind"<>'ITEM_SUBTOTAL' OR
   x."commissionBaseAmount" IS DISTINCT FROM x."subtotal"::bigint OR
   x."amount" IS DISTINCT FROM x."total"::bigint OR
   x."total"::numeric <> x."subtotal"::numeric+x."deliveryFee"::numeric OR
   x."total"::numeric <> trunc(x."total"::numeric) OR
   x."subtotal"::numeric <> trunc(x."subtotal"::numeric) OR
   x."deliveryFee"::numeric <> trunc(x."deliveryFee"::numeric) OR
   x.order_status NOT IN ('REQUESTED','CONFIRMED') THEN RETURN NULL; END IF;
 SELECT * INTO approved FROM public."marketplacePlatform3PctCheckoutDefaultRead"();
 -- The isolated 3% platform default reader is independently backed by immutable
 -- approval audit. Tenant-specific approvals are not broadened by this patch.
 IF NOT FOUND OR approved."id" IS DISTINCT FROM x."commissionPolicyId" OR
   approved."approvedAt" IS DISTINCT FROM x."commissionApprovedAt" OR
   approved."rateBps"<>300 OR approved."commissionBase"<>'ITEM_SUBTOTAL' THEN RETURN NULL; END IF;
 IF NOT EXISTS (SELECT 1 FROM public."MarketplaceRequestItem" li WHERE li."requestId"=x."orderId") OR
  EXISTS (SELECT 1 FROM public."MarketplaceRequestItem" li
    WHERE li."requestId"=x."orderId" AND
       (li."quantity"<=0 OR li."quantity"<>COALESCE((SELECT sum(rr."quantity") FROM public."MarketplaceRequestReservation" rr
       WHERE rr."requestId"=x."orderId" AND rr."requestItemId"=li."id" AND rr."tenantId"=x."tenantId"
       AND rr."productId"=li."productId" AND rr."releasedAt" IS NULL AND rr."completedAt" IS NULL),0)))
 THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('source','RESTRICTED_POSTGRES_COMMITTED_CUSTODY',
  'reference',x.reference,'tenantId',x."tenantId",'orderId',x."orderId",
  'intentId',x."intentId",'attemptId',x."attemptId",'amount',x."amount"::text,
  'provider','FLUTTERWAVE','currency','RWF','countryCode','RW',
  'commissionRateBps',300,'commissionBaseKind','ITEM_SUBTOTAL','policyApproved',true,
  'sellerBearsProviderFee',true,'stockReserved',true,'idempotencyReserved',true,
  'payoutAuthorized',false,'financialReleaseAuthorized',false);
END $function$
;

REVOKE ALL ON FUNCTION public."marketplaceM6ReserveLiveCheckout"(text,text,text,text,text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public."marketplaceM6LoadCommittedLiveReservation"(text) FROM PUBLIC;
-- Existing restricted-role EXECUTE grants, SECURITY DEFINER owner, RLS and
-- independent reader rights require target-environment verification.

DO $m6_postflight$
DECLARE x oid;
BEGIN
 FOR x IN SELECT p.oid FROM pg_proc p WHERE p.oid IN (
 'public."marketplaceM6ReserveLiveCheckout"(text,text,text,text,text,text,text)'::regprocedure,
 'public."marketplaceM6LoadCommittedLiveReservation"(text)'::regprocedure) LOOP
  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid=x) THEN RAISE EXCEPTION 'M6_SECURITY_DEFINER_REQUIRED'; END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p,LATERAL aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) acl
       WHERE p.oid=x AND acl.grantee=0 AND acl.privilege_type='EXECUTE') THEN
   RAISE EXCEPTION 'M6_PUBLIC_EXECUTE_FORBIDDEN'; END IF;
 END LOOP;
END $m6_postflight$;
COMMIT;
