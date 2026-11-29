-- STORVEX M3: correct read-only queue admission without granting UPDATE.
-- Additive repair: preserves original migration and SECURITY DEFINER ownership.
-- Queue admission never posts, settles, or authorizes financial release.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='45s';
DO $pre$
BEGIN
 IF current_user<>'postgres' OR current_database()<>'storvex_m3_accept_1794654862_22898' THEN
   RAISE EXCEPTION 'ISOLATED_CLONE_ADMIN_REQUIRED'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure(
 'public."marketplaceM3EnqueueAttemptVerification"(text,text)')
 AND pg_get_userbyid(p.proowner)='storvex_web05_queue_owner'
 AND p.prosecdef AND position('FOR SHARE OF a,i,o' IN p.prosrc)>0) THEN
   RAISE EXCEPTION 'QUEUE_CONTRACT_CHANGED_STOP'; END IF;
 IF has_table_privilege('storvex_web05_queue_owner',
 'public."MarketplacePaymentAttempt"','UPDATE') THEN
   RAISE EXCEPTION 'QUEUE_OWNER_MUST_REMAIN_READ_ONLY'; END IF;
END $pre$;
CREATE OR REPLACE FUNCTION public."marketplaceM3EnqueueAttemptVerification"(
  p_tenant text,p_attempt text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog
AS $body$
DECLARE v record; task record;
BEGIN
  IF p_tenant IS NULL OR p_tenant !~ '^[A-Za-z0-9_-]{1,100}$' OR
     p_attempt IS NULL OR p_attempt !~ '^[A-Za-z0-9_-]{1,100}$' THEN
    RAISE EXCEPTION 'M3_QUEUE_INVALID_ATTEMPT' USING ERRCODE='22023';
  END IF;
  SELECT a.id,a."tenantId",a."intentId",a."providerTransactionId",i."requestId"
  INTO v
  FROM public."MarketplacePaymentAttempt" a
  JOIN public."MarketplacePaymentIntent" i
    ON i.id=a."intentId" AND i."tenantId"=a."tenantId"
  JOIN public."MarketplaceRequest" o
    ON o.id=i."requestId" AND o."tenantId"=i."tenantId"
  WHERE a.id=p_attempt AND a."tenantId"=p_tenant
    AND a.provider='FLUTTERWAVE' AND a.currency='RWF' AND a.status='PENDING'
    AND a."providerTransactionId" ~ '^[1-9][0-9]{0,18}$'
    AND i.status='PROCESSING' AND i.currency='RWF' AND i."countryCode"='RW'
    AND i."commissionRateBps"=300 AND i."commissionBaseKind"='ITEM_SUBTOTAL'
    AND i."commissionApprovedAt" IS NOT NULL AND o.status='CONFIRMED'
  ;
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public."MarketplaceRequestItem" item
       WHERE item."requestId"=v."requestId") OR EXISTS(
       SELECT 1 FROM public."MarketplaceRequestItem" item
       WHERE item."requestId"=v."requestId" AND NOT EXISTS(
         SELECT 1 FROM public."MarketplaceRequestReservation" res
         WHERE res."requestId"=item."requestId" AND res."requestItemId"=item.id
           AND res."tenantId"=p_tenant AND res."productId"=item."productId"
           AND res."releasedAt" IS NULL AND res."completedAt" IS NULL
         GROUP BY res."requestItemId" HAVING sum(res.quantity)=item.quantity)) THEN
    RAISE EXCEPTION 'M3_QUEUE_ATTEMPT_NOT_ELIGIBLE' USING ERRCODE='42501';
  END IF;
  INSERT INTO public."MarketplaceWeb05VerificationTask"("tenantId",kind,"recordId")
  VALUES(p_tenant,'PAYMENT',p_attempt)
  ON CONFLICT ("tenantId",kind,"recordId") DO NOTHING;
  SELECT id,state INTO task FROM public."MarketplaceWeb05VerificationTask"
  WHERE "tenantId"=p_tenant AND kind='PAYMENT' AND "recordId"=p_attempt;
  RETURN jsonb_build_object('jobId',task.id::text,'state',task.state,
    'financialReleaseAuthorized',false);
END $body$;
DO $post$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure(
 'public."marketplaceM3EnqueueAttemptVerification"(text,text)')
 AND pg_get_userbyid(p.proowner)='storvex_web05_queue_owner'
 AND p.prosecdef AND position('FOR SHARE OF a,i,o' IN p.prosrc)=0) THEN
   RAISE EXCEPTION 'QUEUE_FUNCTION_REPAIR_FAILED'; END IF;
 IF has_table_privilege('storvex_web05_queue_owner',
 'public."MarketplacePaymentAttempt"','UPDATE') OR
    has_function_privilege('storvex_user',
 'public."marketplaceM3EnqueueAttemptVerification"(text,text)','EXECUTE') OR
    NOT has_function_privilege('storvex_web05_queue_producer',
 'public."marketplaceM3EnqueueAttemptVerification"(text,text)','EXECUTE') THEN
   RAISE EXCEPTION 'QUEUE_AUTHORIZATION_WEAKENED'; END IF;
END $post$;
COMMIT;
