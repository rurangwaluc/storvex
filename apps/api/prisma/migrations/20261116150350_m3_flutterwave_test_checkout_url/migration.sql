-- STORVEX M3 / Flutterwave TEST hosted checkout URL
-- Additive correction to existing checkout confirmation.
-- No changes to payment authority or financial custody.

CREATE OR REPLACE FUNCTION public."marketplaceBuyerTestCheckoutConfirm"(p_tenant text, p_intent text, p_attempt text, p_reference text, p_url text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_session record;
BEGIN
 IF p_url IS NULL OR length(p_url)>2048 OR NOT (
   p_url ~ '^https://checkout[.]flutterwave[.]com/v3/hosted/pay/[A-Za-z0-9_/?=&%.-]+$'
   OR p_url ~ '^https://checkout-v2[.]dev-flutterwave[.]com/(pay|v3/hosted/pay)/[A-Za-z0-9_/?=&%.-]+$'
 ) THEN
  RAISE EXCEPTION 'CHECKOUT_URL_DENIED' USING ERRCODE='42501';
 END IF;
 SELECT * INTO v_session
 FROM public."MarketplaceBuyerTestCheckoutSession"
 WHERE "attemptId"=p_attempt
 FOR UPDATE;
 IF NOT FOUND
    OR v_session."tenantId" IS DISTINCT FROM p_tenant
    OR v_session."intentId" IS DISTINCT FROM p_intent
    OR v_session."reference" IS DISTINCT FROM p_reference
    OR v_session."state"<>'CLAIMED' THEN
  RAISE EXCEPTION 'CHECKOUT_CONFIRM_DENIED' USING ERRCODE='42501';
 END IF;
 UPDATE public."MarketplaceBuyerTestCheckoutSession"
 SET "state"='READY',"checkoutUrl"=p_url,"updatedAt"=now()
 WHERE "attemptId"=p_attempt;
 RETURN jsonb_build_object(
  'committed',true,
  'state','READY',
  'tenantId',p_tenant,
  'attemptId',p_attempt,
  'reference',p_reference,
  'checkoutUrl',p_url
 );
END $function$;
