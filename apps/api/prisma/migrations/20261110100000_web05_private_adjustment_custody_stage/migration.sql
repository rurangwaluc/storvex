-- WEB-05: STAGED non-callable refund/fee custody writer and narrow posterior source permissions.
-- REVIEW REQUIRED before trusted provider bridge; no funds or API release.
DO $pre$
DECLARE t text;
BEGIN
 IF current_database()<>'storvex_local' THEN RAISE EXCEPTION 'WEB05_LOCAL_ONLY'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='storvex_marketplace_ledger_owner'
  AND NOT rolcanlogin AND NOT rolbypassrls AND NOT rolsuper) THEN RAISE EXCEPTION 'WEB05_POSTER_OWNER_INVALID'; END IF;
 IF to_regprocedure('public."marketplaceWeb05PostPrivateAdjustment"(text,text,text)') IS NULL
 THEN RAISE EXCEPTION 'WEB05_POSTER_NOT_INSTALLED'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='storvex_web05_adjustment_custody_owner')
 OR to_regprocedure('public."marketplaceWeb05StagePrivateCustody"(text,text,text,text,text,text,bigint,text,text,timestamptz)') IS NOT NULL
 THEN RAISE EXCEPTION 'WEB05_STAGE_ALREADY_PRESENT'; END IF;
 FOREACH t IN ARRAY ARRAY['MarketplaceRefund','MarketplaceSettlement','MarketplaceWeb05RefundCustody','MarketplaceWeb05ProviderFeeCustody'] LOOP
  IF to_regclass(format('public.%I',t)) IS NULL THEN RAISE EXCEPTION 'WEB05_MISSING_TABLE: %',t; END IF;
 END LOOP;
 FOREACH t IN ARRAY ARRAY['MarketplaceWeb05RefundCustody','MarketplaceWeb05ProviderFeeCustody'] LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='public' AND c.relname=t AND c.relrowsecurity AND c.relforcerowsecurity)
  THEN RAISE EXCEPTION 'WEB05_FORCED_RLS_REQUIRED: %',t; END IF;
  IF EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename=t
   AND policyname IN ('web05_private_refund_stage_insert','web05_private_fee_stage_insert'))
  THEN RAISE EXCEPTION 'WEB05_UNEXPECTED_CUSTODY_POLICY: %',t; END IF;
 END LOOP;
END $pre$;

-- Private ledger function uses SELECT ... FOR UPDATE on these parent records.
-- Only its existing NOLOGIN owner receives these privileges. No application grants.
GRANT SELECT ON public."MarketplaceRefund",public."MarketplaceSettlement" TO storvex_marketplace_ledger_owner;
GRANT UPDATE ("status") ON public."MarketplaceRefund" TO storvex_marketplace_ledger_owner;
GRANT UPDATE ("status") ON public."MarketplaceSettlement" TO storvex_marketplace_ledger_owner;
DO $parent_policies$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['MarketplaceRefund','MarketplaceSettlement'] LOOP
  IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
     WHERE n.nspname='public' AND c.relname=t AND c.relrowsecurity)
  THEN
    IF EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename=t
      AND policyname IN ('web05_private_post_parent_read','web05_private_post_parent_lock'))
    THEN RAISE EXCEPTION 'WEB05_PARENT_POLICY_COLLISION: %',t; END IF;
    EXECUTE format('CREATE POLICY web05_private_post_parent_read ON public.%I FOR SELECT TO storvex_marketplace_ledger_owner USING (true)',t);
    EXECUTE format('CREATE POLICY web05_private_post_parent_lock ON public.%I FOR UPDATE TO storvex_marketplace_ledger_owner USING (true) WITH CHECK (false)',t);
  END IF;
 END LOOP;
END $parent_policies$;

-- NOLOGIN, NOINHERIT, NOBYPASSRLS; no role memberships, no password.
CREATE ROLE storvex_web05_adjustment_custody_owner NOLOGIN NOINHERIT NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO storvex_web05_adjustment_custody_owner;
-- Existing integrity triggers SELECT source rows as the function owner.
GRANT SELECT ON public."MarketplaceRefund",public."MarketplaceVerifiedTransaction"
 TO storvex_web05_adjustment_custody_owner;
DO $source_policies$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['MarketplaceRefund','MarketplaceVerifiedTransaction'] LOOP
  IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname=t AND c.relrowsecurity)
  THEN
   IF EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename=t
       AND policyname='web05_private_custody_source_read')
   THEN RAISE EXCEPTION 'WEB05_SOURCE_READ_POLICY_COLLISION: %',t; END IF;
   EXECUTE format('CREATE POLICY web05_private_custody_source_read ON public.%I FOR SELECT TO storvex_web05_adjustment_custody_owner USING (true)',t);
  END IF;
 END LOOP;
END $source_policies$;
GRANT INSERT ON public."MarketplaceWeb05RefundCustody",public."MarketplaceWeb05ProviderFeeCustody"
 TO storvex_web05_adjustment_custody_owner;
CREATE POLICY web05_private_refund_stage_insert ON public."MarketplaceWeb05RefundCustody"
 FOR INSERT TO storvex_web05_adjustment_custody_owner WITH CHECK ("releaseAuthorized"=false);
CREATE POLICY web05_private_fee_stage_insert ON public."MarketplaceWeb05ProviderFeeCustody"
 FOR INSERT TO storvex_web05_adjustment_custody_owner WITH CHECK ("releaseAuthorized"=false);

-- This function is intentionally NOT callable by any runtime. Its input fields
-- are NOT independently authenticated: digest format alone is never authenticity.
-- A trusted provider-admission bridge must be implemented and accepted separately.
CREATE FUNCTION public."marketplaceWeb05StagePrivateCustody"(
 p_kind text, p_id text, p_tenant text, p_transaction text, p_source text,
 p_provider_id text, p_amount bigint, p_bearer text, p_payload_sha256 text,
 p_verified_at timestamptz
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,pg_temp AS $body$
BEGIN
 IF p_kind NOT IN ('REFUND','FEE') OR p_id !~ '^[A-Za-z0-9_-]{1,100}$'
 OR p_tenant !~ '^[A-Za-z0-9_-]{1,100}$' OR p_transaction !~ '^[A-Za-z0-9_-]{1,100}$'
 OR p_source IS NULL OR length(p_source) NOT BETWEEN 1 AND 256
 OR p_provider_id IS NULL OR length(p_provider_id) NOT BETWEEN 1 AND 256
 OR p_payload_sha256 !~ '^[0-9a-f]{64}$' OR p_verified_at IS NULL
 OR p_verified_at > transaction_timestamp() + interval '5 minutes'
 OR p_amount IS NULL OR p_amount<0
 THEN RAISE EXCEPTION 'WEB05_CUSTODY_STAGE_INVALID' USING ERRCODE='22023'; END IF;
 IF p_kind='REFUND' THEN
  IF p_amount=0 OR p_bearer IS NOT NULL THEN RAISE EXCEPTION 'WEB05_REFUND_STAGE_INVALID'; END IF;
  -- Source identity and finalized refund status are checked by immutable trigger.
  INSERT INTO public."MarketplaceWeb05RefundCustody"
   ("id","tenantId","transactionId","refundId","provider","providerRefundId",
   "providerStatus","currency","amount","verificationMethod","payloadSha256",
   "verifiedAt","releaseAuthorized")
  VALUES(p_id,p_tenant,p_transaction,p_source,'FLUTTERWAVE',p_provider_id,
   'SUCCEEDED','RWF',p_amount,'PROVIDER_REQUERY',p_payload_sha256,p_verified_at,false);
 ELSE
  IF p_bearer NOT IN ('SELLER','PLATFORM') THEN RAISE EXCEPTION 'WEB05_FEE_BEARER_NOT_APPROVED'; END IF;
  INSERT INTO public."MarketplaceWeb05ProviderFeeCustody"
   ("id","tenantId","transactionId","provider","providerTransactionId",
   "currency","feeAmount","feeBearer","verificationMethod","payloadSha256",
   "verifiedAt","releaseAuthorized")
  VALUES(p_id,p_tenant,p_transaction,'FLUTTERWAVE',p_provider_id,
   'RWF',p_amount,p_bearer,'PROVIDER_REQUERY',p_payload_sha256,p_verified_at,false);
 END IF;
 RETURN p_id;
END $body$;
ALTER FUNCTION public."marketplaceWeb05StagePrivateCustody"(text,text,text,text,text,text,bigint,text,text,timestamptz)
 OWNER TO storvex_web05_adjustment_custody_owner;
REVOKE ALL ON FUNCTION public."marketplaceWeb05StagePrivateCustody"(text,text,text,text,text,text,bigint,text,text,timestamptz) FROM PUBLIC;
DO $verify$
DECLARE f regprocedure;
BEGIN
 f:=to_regprocedure('public."marketplaceWeb05StagePrivateCustody"(text,text,text,text,text,text,bigint,text,text,timestamptz)');
 IF f IS NULL THEN RAISE EXCEPTION 'WEB05_STAGE_FUNCTION_MISSING'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='storvex_web05_adjustment_custody_owner'
   AND (rolcanlogin OR rolbypassrls OR rolsuper OR rolinherit)) THEN RAISE EXCEPTION 'WEB05_CUSTODY_ROLE_INVALID'; END IF;
 IF EXISTS(SELECT 1 FROM pg_auth_members am JOIN pg_roles r ON r.oid=am.roleid
    WHERE r.rolname='storvex_web05_adjustment_custody_owner') THEN RAISE EXCEPTION 'WEB05_CUSTODY_MEMBERSHIP_FORBIDDEN'; END IF;
 IF EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
   WHERE p.oid=f AND a.grantee=0 AND a.privilege_type='EXECUTE') THEN RAISE EXCEPTION 'WEB05_PUBLIC_EXECUTE_FORBIDDEN'; END IF;
 IF has_function_privilege('be08_restricted_executor',f,'EXECUTE') THEN RAISE EXCEPTION 'WEB05_BE08_EXECUTE_FORBIDDEN'; END IF;
 IF has_function_privilege('storvex_marketplace_ledger_owner',f,'EXECUTE') THEN RAISE EXCEPTION 'WEB05_POSTER_WRITER_ROLE_SEPARATION_FAILED'; END IF;
 RAISE NOTICE 'PASS: private staged writer, source read permissions and forced custody RLS; no runtime execution';
END $verify$;
