-- Keep TEST checkout persistence compatible with Flutterwave's current hosted
-- checkout origin. This changes URL validation only; custody state and grants
-- remain unchanged, and quarantined sessions are deliberately not recovered.
DO $pre$
BEGIN
 IF current_user <> 'storvex_marketplace_checkout_owner' THEN
  RAISE EXCEPTION 'CHECKOUT_MIGRATION_OWNER_REQUIRED';
 END IF;
 IF current_database() <> 'storvex_local'
    AND current_database() !~ '^storvex_m3_accept_[A-Za-z0-9_]+$' THEN
  RAISE EXCEPTION 'TEST_DATABASE_REQUIRED';
 END IF;
 IF to_regprocedure('public."marketplaceBuyerTestCheckoutConfirm"(text,text,text,text,text)') IS NULL THEN
  RAISE EXCEPTION 'CHECKOUT_CONFIRM_FUNCTION_MISSING';
 END IF;
 IF NOT EXISTS (
  SELECT 1
  FROM pg_proc p
  JOIN pg_roles r ON r.oid = p.proowner
  WHERE p.oid = to_regprocedure('public."marketplaceBuyerTestCheckoutConfirm"(text,text,text,text,text)')
    AND r.rolname = 'storvex_marketplace_checkout_owner'
    AND p.prosecdef
 ) THEN
  RAISE EXCEPTION 'CHECKOUT_CONFIRM_AUTHORITY_INVALID';
 END IF;
END $pre$;

CREATE OR REPLACE FUNCTION public."marketplaceBuyerTestCheckoutConfirm"(
 p_tenant text,
 p_intent text,
 p_attempt text,
 p_reference text,
 p_url text
) RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path=pg_catalog,public
AS $body$
DECLARE v_session record;
BEGIN
 IF p_url IS NULL OR length(p_url)>2048 OR NOT (
   p_url ~ '^https://checkout[.]flutterwave[.]com/v3/hosted/pay/[A-Za-z0-9_/?=&%.-]+$'
   OR p_url ~ '^https://checkout-v2[.]dev-flutterwave[.]com/pay/[A-Za-z0-9_/?=&%.-]+$'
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
END $body$;

REVOKE ALL ON FUNCTION public."marketplaceBuyerTestCheckoutConfirm"(text,text,text,text,text)
 FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public."marketplaceBuyerTestCheckoutConfirm"(text,text,text,text,text)
 TO storvex_marketplace_checkout_test;

DO $verify$
BEGIN
 IF has_table_privilege(
  'storvex_marketplace_checkout_test',
  'public."MarketplaceBuyerTestCheckoutSession"',
  'SELECT,INSERT,UPDATE,DELETE'
 ) THEN
  RAISE EXCEPTION 'DIRECT_SESSION_TABLE_ACCESS';
 END IF;
 IF EXISTS (
  SELECT 1
  FROM pg_catalog.pg_proc p
  CROSS JOIN LATERAL pg_catalog.aclexplode(
    COALESCE(
      p.proacl,
      pg_catalog.acldefault('f', p.proowner)
    )
  ) AS acl
  WHERE p.oid = to_regprocedure(
    'public."marketplaceBuyerTestCheckoutConfirm"(text,text,text,text,text)'
  )
    AND acl.grantee = 0
    AND acl.privilege_type = 'EXECUTE'
 ) THEN
  RAISE EXCEPTION 'PUBLIC_EXECUTE';
 END IF;
END $verify$;
