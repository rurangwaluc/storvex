-- TEST-only provider checkout persistence; no verified-payment or ledger authority.
-- Install as postgres in storvex_local with checkout flags OFF.
DO $pre$
BEGIN
 IF current_database()<>'storvex_local' OR current_user<>'postgres' THEN RAISE EXCEPTION 'TEST_DATABASE_ADMIN_REQUIRED'; END IF;
 IF to_regclass('public."MarketplaceBuyerTestCheckoutSession"') IS NOT NULL THEN RAISE EXCEPTION 'CHECKOUT_SESSION_ALREADY_INSTALLED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='storvex_marketplace_checkout_owner' AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls) THEN RAISE EXCEPTION 'CHECKOUT_OWNER_MISSING'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='storvex_marketplace_checkout_test' AND rolcanlogin AND NOT rolsuper AND NOT rolbypassrls) THEN RAISE EXCEPTION 'CHECKOUT_LOGIN_MISSING'; END IF;
 IF to_regprocedure('public."marketplaceBuyerReserveTestAttemptReview"(text,text,text,text,text,text,text)') IS NULL THEN RAISE EXCEPTION 'CUSTODY_FUNCTION_MISSING'; END IF;
 IF has_table_privilege('storvex_marketplace_checkout_test','public."MarketplacePaymentAttempt"','INSERT,UPDATE,DELETE') THEN RAISE EXCEPTION 'CHECKOUT_HAS_DIRECT_PAYMENT_WRITES'; END IF;
END $pre$;
CREATE TABLE public."MarketplaceBuyerTestCheckoutSession" (
 "attemptId" text PRIMARY KEY,
 "tenantId" text NOT NULL,
 "intentId" text NOT NULL,
 "reference" text NOT NULL UNIQUE,
 "state" text NOT NULL CHECK ("state" IN ('CLAIMED','READY','QUARANTINED')),
 "checkoutUrl" text,
 "createdAt" timestamptz NOT NULL DEFAULT now(),
 "updatedAt" timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT svx_checkout_url_state CHECK (("state"='READY' AND "checkoutUrl" IS NOT NULL) OR ("state"<>'READY' AND "checkoutUrl" IS NULL))
);
ALTER TABLE public."MarketplaceBuyerTestCheckoutSession" OWNER TO storvex_marketplace_checkout_owner;
ALTER TABLE public."MarketplaceBuyerTestCheckoutSession" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceBuyerTestCheckoutSession" FORCE ROW LEVEL SECURITY;
CREATE POLICY svx_checkout_owner_session ON public."MarketplaceBuyerTestCheckoutSession" FOR ALL TO storvex_marketplace_checkout_owner USING (true) WITH CHECK (true);
REVOKE ALL ON public."MarketplaceBuyerTestCheckoutSession" FROM PUBLIC,storvex_marketplace_checkout_test;
CREATE FUNCTION public."marketplaceBuyerTestCheckoutClaim"(p_tenant text,p_intent text,p_attempt text,p_reference text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $body$
DECLARE v_attempt record;v_session record;v_new boolean:=false;
BEGIN
 IF p_tenant IS NULL OR p_intent IS NULL OR p_attempt IS NULL OR p_reference IS NULL OR
    length(p_tenant)>160 OR length(p_intent)>160 OR length(p_attempt)>160 OR length(p_reference)>100
    OR length(p_reference)<12 THEN RAISE EXCEPTION 'CHECKOUT_CLAIM_DENIED' USING ERRCODE='42501'; END IF;
 SELECT a."id",a."tenantId",a."intentId",a."checkoutReference",a."status",a."provider",
        i."status" AS intent_status, i."amount",i."currency"
 INTO v_attempt FROM public."MarketplacePaymentAttempt" a
 JOIN public."MarketplacePaymentIntent" i ON i."id"=a."intentId" AND i."tenantId"=a."tenantId"
 WHERE a."id"=p_attempt AND a."tenantId"=p_tenant AND a."intentId"=p_intent FOR UPDATE OF a,i;
 IF NOT FOUND OR v_attempt."checkoutReference" IS DISTINCT FROM p_reference OR
   v_attempt."status"<>'PENDING' OR v_attempt."intent_status"<>'PROCESSING' OR
   v_attempt."provider"<>'FLUTTERWAVE' OR v_attempt."currency"<>'RWF' OR v_attempt."amount"<=0
 THEN RAISE EXCEPTION 'CHECKOUT_CLAIM_DENIED' USING ERRCODE='42501'; END IF;
 INSERT INTO public."MarketplaceBuyerTestCheckoutSession"("attemptId","tenantId","intentId","reference","state")
 VALUES(p_attempt,p_tenant,p_intent,p_reference,'CLAIMED') ON CONFLICT ("attemptId") DO NOTHING;
 v_new:=FOUND;
 SELECT * INTO v_session FROM public."MarketplaceBuyerTestCheckoutSession" WHERE "attemptId"=p_attempt FOR UPDATE;
 IF NOT FOUND OR v_session."tenantId"<>p_tenant OR v_session."intentId"<>p_intent OR v_session."reference"<>p_reference THEN
   RAISE EXCEPTION 'CHECKOUT_CLAIM_CONFLICT' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('committed',true,'tenantId',p_tenant,'attemptId',p_attempt,'reference',p_reference,
 'state',CASE WHEN v_session."state"='READY' THEN 'READY' WHEN v_new THEN 'CLAIMED' ELSE 'IN_FLIGHT' END,
 'firstClaim',v_new,'checkoutUrl',v_session."checkoutUrl");
END $body$;
CREATE FUNCTION public."marketplaceBuyerTestCheckoutConfirm"(p_tenant text,p_intent text,p_attempt text,p_reference text,p_url text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $body$
DECLARE v_session record;
BEGIN
 IF p_url IS NULL OR length(p_url)>2048 OR p_url !~ '^https://checkout-v2[.]dev-flutterwave[.]com/pay/[A-Za-z0-9_/?=&%.-]+$'
 THEN RAISE EXCEPTION 'CHECKOUT_URL_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO v_session FROM public."MarketplaceBuyerTestCheckoutSession" WHERE "attemptId"=p_attempt FOR UPDATE;
 IF NOT FOUND OR v_session."tenantId" IS DISTINCT FROM p_tenant OR v_session."intentId" IS DISTINCT FROM p_intent OR
 v_session."reference" IS DISTINCT FROM p_reference OR v_session."state"<>'CLAIMED'
 THEN RAISE EXCEPTION 'CHECKOUT_CONFIRM_DENIED' USING ERRCODE='42501'; END IF;
 UPDATE public."MarketplaceBuyerTestCheckoutSession" SET "state"='READY',"checkoutUrl"=p_url,"updatedAt"=now()
 WHERE "attemptId"=p_attempt;
 RETURN jsonb_build_object('committed',true,'state','READY','tenantId',p_tenant,'attemptId',p_attempt,'reference',p_reference,'checkoutUrl',p_url);
END $body$;
CREATE FUNCTION public."marketplaceBuyerTestCheckoutQuarantine"(p_tenant text,p_intent text,p_attempt text,p_reference text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $body$
DECLARE v_session record;
BEGIN
 SELECT * INTO v_session FROM public."MarketplaceBuyerTestCheckoutSession" WHERE "attemptId"=p_attempt FOR UPDATE;
 IF NOT FOUND OR v_session."tenantId" IS DISTINCT FROM p_tenant OR v_session."intentId" IS DISTINCT FROM p_intent OR
   v_session."reference" IS DISTINCT FROM p_reference THEN RAISE EXCEPTION 'CHECKOUT_QUARANTINE_DENIED' USING ERRCODE='42501'; END IF;
 IF v_session."state"='CLAIMED' THEN
  UPDATE public."MarketplaceBuyerTestCheckoutSession" SET "state"='QUARANTINED',"updatedAt"=now() WHERE "attemptId"=p_attempt;
 END IF;
 RETURN jsonb_build_object('committed',true,'state',CASE WHEN v_session."state"='CLAIMED' THEN 'QUARANTINED' ELSE v_session."state" END);
END $body$;
ALTER FUNCTION public."marketplaceBuyerTestCheckoutClaim"(text,text,text,text) OWNER TO storvex_marketplace_checkout_owner;
ALTER FUNCTION public."marketplaceBuyerTestCheckoutConfirm"(text,text,text,text,text) OWNER TO storvex_marketplace_checkout_owner;
ALTER FUNCTION public."marketplaceBuyerTestCheckoutQuarantine"(text,text,text,text) OWNER TO storvex_marketplace_checkout_owner;
REVOKE ALL ON FUNCTION public."marketplaceBuyerTestCheckoutClaim"(text,text,text,text), public."marketplaceBuyerTestCheckoutConfirm"(text,text,text,text,text),public."marketplaceBuyerTestCheckoutQuarantine"(text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public."marketplaceBuyerTestCheckoutClaim"(text,text,text,text), public."marketplaceBuyerTestCheckoutConfirm"(text,text,text,text,text),public."marketplaceBuyerTestCheckoutQuarantine"(text,text,text,text) TO storvex_marketplace_checkout_test;
DO $verify$
BEGIN
 IF has_table_privilege('storvex_marketplace_checkout_test','public."MarketplaceBuyerTestCheckoutSession"','SELECT,INSERT,UPDATE,DELETE') THEN RAISE EXCEPTION 'DIRECT_SESSION_TABLE_ACCESS'; END IF;
 IF EXISTS(SELECT 1 FROM pg_proc p,LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
  WHERE p.oid IN (to_regprocedure('public."marketplaceBuyerTestCheckoutClaim"(text,text,text,text)'),to_regprocedure('public."marketplaceBuyerTestCheckoutConfirm"(text,text,text,text,text)'),to_regprocedure('public."marketplaceBuyerTestCheckoutQuarantine"(text,text,text,text)'))
  AND a.grantee=0 AND a.privilege_type='EXECUTE') THEN RAISE EXCEPTION 'PUBLIC_EXECUTE'; END IF;
END $verify$;
