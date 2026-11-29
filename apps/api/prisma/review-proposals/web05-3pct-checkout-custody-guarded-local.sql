\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '45s';
DO $guarded$
DECLARE
  f_intent oid := to_regprocedure('public."marketplaceBuyerCreateTestIntentReview"(text,text,text,text,text)');
  f_attempt oid := to_regprocedure('public."marketplaceBuyerReserveTestAttemptReview"(text,text,text,text,text,text,text)');
  a text;
  b text;
  p1 text := 'IF mod(v_base*500,10000)<>0';
  p2 text := 'IF mod(v_base*v_policy."rateBps",10000)<>0';
BEGIN
  IF current_database() <> 'storvex_local' THEN RAISE EXCEPTION 'LOCAL_DB_ONLY'; END IF;
  IF f_intent IS NULL OR f_attempt IS NULL THEN RAISE EXCEPTION 'CHECKOUT_FUNCTION_MISSING'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='storvex_marketplace_checkout_owner' AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls) THEN RAISE EXCEPTION 'CHECKOUT_OWNER_UNSAFE'; END IF;
  IF EXISTS (
    SELECT 1 FROM pg_proc
    WHERE oid IN (f_intent,f_attempt)
      AND (NOT prosecdef OR pg_get_userbyid(proowner)<>'storvex_marketplace_checkout_owner')
  ) THEN RAISE EXCEPTION 'CHECKOUT_OWNER_OR_SECURITY_CHANGED'; END IF;
  IF EXISTS(
    SELECT 1 FROM pg_proc p, LATERAL aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) grant_record
    WHERE p.oid IN (f_intent,f_attempt) AND grant_record.grantee=0 AND grant_record.privilege_type='EXECUTE'
  ) THEN RAISE EXCEPTION 'PUBLIC_EXECUTE_FORBIDDEN'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public."MarketplaceCommissionPolicy" WHERE id='6563e579-dc34-48cf-af60-3f1b3b1baf70' AND version=1 AND "rateBps"=500 AND status='APPROVED') THEN RAISE EXCEPTION 'V1_HISTORY_INVALID'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public."MarketplaceCommissionPolicy" WHERE id='svx_rw_3pct_gizmocean_v2' AND version=2 AND "rateBps"=300 AND status='DRAFT') THEN RAISE EXCEPTION 'V2_MUST_STAY_DRAFT'; END IF;
  SELECT pg_get_functiondef(f_intent) INTO a;
  SELECT pg_get_functiondef(f_attempt) INTO b;
  IF position(p1 IN a)>0 THEN
    IF position('AND p."currency"=''RWF'' AND p."rateBps"=500' IN a)=0
       OR position('ORDER BY p."version" DESC LIMIT 1 FOR SHARE;' IN a)=0
       OR position('v_base,500,''ITEM_SUBTOTAL'',v_policy."approvedAt"' IN a)=0
       OR position('v_intent."commissionRateBps" <> 500' IN a)=0
       OR position('''commissionRateBps'',500,' IN a)=0
    THEN RAISE EXCEPTION 'INTENT_SOURCE_REVISION_UNEXPECTED'; END IF;
    -- Validate the rate only after the trusted database policy has been selected.
    a:=replace(a, ' -- Exact integral commission required for zero-decimal RWF.'||chr(10)||' IF mod(v_base*500,10000)<>0'||chr(10)||' THEN RAISE EXCEPTION ''BUYER_PAYMENT_COMMISSION_NOT_EXACT'' USING ERRCODE=''22023''; END IF;'||chr(10), '');
    IF position(p1 IN a)>0 THEN RAISE EXCEPTION 'INTENT_EXACT_RATE_GUARD_REMOVAL_FAILED'; END IF;
    a:=replace(a,'AND p."currency"=''RWF'' AND p."rateBps"=500', 'AND p."currency"=''RWF'' AND p."rateBps" IN (300,500)');
    a:=replace(a,'ORDER BY p."version" DESC LIMIT 1 FOR SHARE;', 'ORDER BY p."effectiveFrom" DESC, p."version" DESC LIMIT 1 FOR SHARE;');
    a:=replace(a,' IF NOT FOUND THEN RAISE EXCEPTION ''BUYER_PAYMENT_POLICY_UNAPPROVED'' USING ERRCODE=''42501''; END IF;',
      ' IF NOT FOUND THEN RAISE EXCEPTION ''BUYER_PAYMENT_POLICY_UNAPPROVED'' USING ERRCODE=''42501''; END IF;'||chr(10)||
      ' IF v_policy."rateBps" NOT IN (300,500) OR mod(v_base::numeric*v_policy."rateBps",10000)<>0 THEN RAISE EXCEPTION ''BUYER_PAYMENT_COMMISSION_NOT_EXACT'' USING ERRCODE=''22023''; END IF;');
    a:=replace(a,'v_base,500,''ITEM_SUBTOTAL'',v_policy."approvedAt"','v_base,v_policy."rateBps",''ITEM_SUBTOTAL'',v_policy."approvedAt"');
    a:=replace(a,'v_intent."commissionRateBps" <> 500','v_intent."commissionRateBps" <> v_policy."rateBps"');
    a:=replace(a,'''commissionRateBps'',500,','''commissionRateBps'',v_policy."rateBps",');
    IF position('mod(v_base::numeric*v_policy."rateBps",10000)<>0' IN a)=0 OR position(p1 IN a)>0 THEN RAISE EXCEPTION 'EXACT_GUARD_MISSING'; END IF;
    EXECUTE a;
  ELSIF position('AND p."currency"=''RWF'' AND p."rateBps" IN (300,500)' IN a)>0
    AND position('v_intent."commissionRateBps" <> v_policy."rateBps"' IN a)>0
    AND position('mod(v_base::numeric*v_policy."rateBps",10000)<>0' IN a)>0 THEN
    RAISE NOTICE 'PASS: Checkout intent already dual-rate';
  ELSE
    RAISE EXCEPTION 'INTENT_FUNCTION_UNEXPECTED';
  END IF;
  IF position('v_intent->>''commissionRateBps'' <> ''500''' IN b)>0 THEN
    b:=replace(b,'v_intent->>''commissionRateBps'' <> ''500''','v_intent->>''commissionRateBps'' NOT IN (''300'',''500'')');
    EXECUTE b;
  ELSIF position('v_intent->>''commissionRateBps'' NOT IN (''300'',''500'')' IN b)>0 THEN
    RAISE NOTICE 'PASS: Checkout attempt already dual-rate';
  ELSE
    RAISE EXCEPTION 'ATTEMPT_FUNCTION_UNEXPECTED';
  END IF;
  SELECT pg_get_functiondef(f_intent) INTO a;
  SELECT pg_get_functiondef(f_attempt) INTO b;
  IF position('p."rateBps" IN (300,500)' IN a)=0
     OR position('''financialPostingAuthorized'',false' IN a)=0
     OR position('''providerCheckoutAuthorized'',false' IN a)=0
     OR position('''payoutAuthorized'',false' IN b)=0
     OR position('''postingAuthorized'',false' IN b)=0
     OR position('NOT IN (''300'',''500'')' IN b)=0
  THEN RAISE EXCEPTION 'POST_PATCH_FINANCE_GUARDS_MISSING'; END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE oid IN(f_intent,f_attempt) AND (NOT prosecdef OR pg_get_userbyid(proowner)<>'storvex_marketplace_checkout_owner')) THEN RAISE EXCEPTION 'POST_PATCH_OWNER_INVALID'; END IF;
  RAISE NOTICE 'PASS: 300/500 checkout selection and exact snapshots; restricted owner and non-posting gates retained';
END $guarded$;
COMMIT;
