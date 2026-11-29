-- Only within storvex_local; never configure a live runtime account here.
DO $p$
BEGIN
 IF current_database()<>'storvex_local' THEN RAISE EXCEPTION 'WRONG_DATABASE'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN
  ('storvex_marketplace_ledger_owner','be08_restricted_executor')) THEN
  RAISE EXCEPTION 'POSTING_ROLE_ALREADY_EXISTS'; END IF;
 IF to_regprocedure('public."marketplacePostVerifiedPaymentRealSchemaDraft"(text,text)') IS NOT NULL THEN
  RAISE EXCEPTION 'POSTING_FUNCTION_ALREADY_EXISTS'; END IF;
 IF EXISTS(SELECT 1 FROM public."MarketplaceLedgerEvent") OR EXISTS(SELECT 1 FROM public."MarketplaceLedgerEntry") THEN
  RAISE EXCEPTION 'LEDGER_NOT_EMPTY'; END IF;
END $p$;
CREATE ROLE storvex_marketplace_ledger_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
CREATE ROLE be08_restricted_executor NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;


-- BE-08 restricted financial posting authority.
-- Install only through approved database administration.
-- Not a production migration; no live financial activation.
-- Existing NOLOGIN roles are required. Never auto-create login credentials.

DO $role$
DECLARE r text;
BEGIN
 FOREACH r IN ARRAY ARRAY[
  'storvex_marketplace_ledger_owner',
  'be08_restricted_executor'
 ] LOOP
  IF NOT EXISTS (
   SELECT 1 FROM pg_roles WHERE rolname=r
   AND NOT rolcanlogin AND NOT rolsuper
   AND NOT rolbypassrls AND NOT rolcreatedb
   AND NOT rolcreaterole
  ) THEN
   RAISE EXCEPTION 'BE08_RESTRICTED_ROLE_REQUIRED: %',r;
  END IF;
 END LOOP;
END $role$;

-- Ledger authorization: fail-closed replacement for the two blanket
-- RESTRICTIVE FOR ALL TO PUBLIC policies. A PUBLIC restrictive policy
-- always vetoes even a named-owner permissive policy. PostgreSQL's
-- default-deny applies to roles with no permissive policies.
-- Do NOT relax this preflight without a separate policy/ACL review.
DO $ledger_preflight$
DECLARE t text; n integer;
BEGIN
  FOREACH t IN ARRAY ARRAY['MarketplaceLedgerEvent','MarketplaceLedgerEntry'] LOOP
    SELECT count(*) INTO n FROM pg_catalog.pg_policies
      WHERE schemaname='public' AND tablename=t;
    IF n<>1 OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_policies
      WHERE schemaname='public' AND tablename=t
        AND policyname=t||'_default_deny'
        AND permissive='RESTRICTIVE' AND cmd='ALL'
        AND roles=ARRAY['public']::name[]
        AND qual='false' AND with_check='false'
    ) THEN
      RAISE EXCEPTION 'BE08_LEDGER_UNREVIEWED_RLS_POLICY: %',t;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname=t
        AND c.relrowsecurity AND c.relforcerowsecurity
    ) THEN RAISE EXCEPTION 'BE08_LEDGER_FORCE_RLS_REQUIRED: %',t; END IF;
  END LOOP;
END $ledger_preflight$;

DROP POLICY "MarketplaceLedgerEvent_default_deny" ON public."MarketplaceLedgerEvent";
DROP POLICY "MarketplaceLedgerEntry_default_deny" ON public."MarketplaceLedgerEntry";
REVOKE ALL ON public."MarketplaceLedgerEvent",public."MarketplaceLedgerEntry" FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON public."MarketplaceLedgerEvent" TO storvex_marketplace_ledger_owner;
GRANT SELECT,INSERT ON public."MarketplaceLedgerEntry" TO storvex_marketplace_ledger_owner;
CREATE POLICY "be08_ledger_event_select" ON public."MarketplaceLedgerEvent"
  FOR SELECT TO storvex_marketplace_ledger_owner USING (true);
CREATE POLICY "be08_ledger_event_insert" ON public."MarketplaceLedgerEvent"
  FOR INSERT TO storvex_marketplace_ledger_owner WITH CHECK (true);
CREATE POLICY "be08_ledger_event_update" ON public."MarketplaceLedgerEvent"
  FOR UPDATE TO storvex_marketplace_ledger_owner USING (true) WITH CHECK (true);
CREATE POLICY "be08_ledger_entry_select" ON public."MarketplaceLedgerEntry"
  FOR SELECT TO storvex_marketplace_ledger_owner USING (true);
CREATE POLICY "be08_ledger_entry_insert" ON public."MarketplaceLedgerEntry"
  FOR INSERT TO storvex_marketplace_ledger_owner WITH CHECK (true);

-- Execution stays restricted to existing NOLOGIN executor; no HTTP mount.
-- Source records need row locks but must not be writable by the worker.
-- Their guarded UPDATE privilege is available only to the NOLOGIN
-- protected owner; direct executor access remains absent.

ALTER TABLE public."MarketplaceVerifiedTransaction"
 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceVerifiedTransaction"
 FORCE ROW LEVEL SECURITY;

ALTER TABLE public."MarketplacePaymentIntent"
 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplacePaymentIntent"
 FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public."MarketplaceVerifiedTransaction" FROM PUBLIC;
REVOKE ALL ON public."MarketplacePaymentIntent" FROM PUBLIC;

GRANT USAGE ON SCHEMA public
 TO storvex_marketplace_ledger_owner,
    be08_restricted_executor;

GRANT SELECT, UPDATE ON
 public."MarketplaceVerifiedTransaction",
 public."MarketplacePaymentIntent"
 TO storvex_marketplace_ledger_owner;

DROP POLICY IF EXISTS "be08_verified_owner_select"
 ON public."MarketplaceVerifiedTransaction";

CREATE POLICY "be08_verified_owner_select"
 ON public."MarketplaceVerifiedTransaction"
 FOR SELECT TO storvex_marketplace_ledger_owner
 USING (true);

DROP POLICY IF EXISTS "be08_verified_owner_lock"
 ON public."MarketplaceVerifiedTransaction";

CREATE POLICY "be08_verified_owner_lock"
 ON public."MarketplaceVerifiedTransaction"
 FOR UPDATE TO storvex_marketplace_ledger_owner
 USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "be08_intent_owner_select"
 ON public."MarketplacePaymentIntent";

CREATE POLICY "be08_intent_owner_select"
 ON public."MarketplacePaymentIntent"
 FOR SELECT TO storvex_marketplace_ledger_owner
 USING (true);

DROP POLICY IF EXISTS "be08_intent_owner_lock"
 ON public."MarketplacePaymentIntent";

CREATE POLICY "be08_intent_owner_lock"
 ON public."MarketplacePaymentIntent"
 FOR UPDATE TO storvex_marketplace_ledger_owner
 USING (true) WITH CHECK (true);


-- WEB-05: the posting owner may read ONLY trusted immutable payment receipts;
-- the executor has no table privilege. Keep forced RLS in effect.
GRANT SELECT ON public."MarketplaceWeb05PaymentReceiptCustody"
 TO storvex_marketplace_ledger_owner;
DROP POLICY IF EXISTS "be08_web05_receipt_owner_read"
 ON public."MarketplaceWeb05PaymentReceiptCustody";
CREATE POLICY "be08_web05_receipt_owner_read"
 ON public."MarketplaceWeb05PaymentReceiptCustody"
 FOR SELECT TO storvex_marketplace_ledger_owner USING (true);

-- This reviewed posting boundary requires immutable source records.
-- DB administrators must install it only after the trusted verified
-- evidence writer has committed its records and their final snapshots.
-- No existing source row may be silently rewritten after verification.

CREATE OR REPLACE FUNCTION public."be08RejectSourceMutation"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path=pg_catalog,pg_temp
AS $guard$
BEGIN
 RAISE EXCEPTION 'BE08_VERIFIED_SOURCE_IMMUTABLE'
 USING ERRCODE='23514';
END
$guard$;

DROP TRIGGER IF EXISTS "be08_verified_source_immutable"
 ON public."MarketplaceVerifiedTransaction";

CREATE TRIGGER "be08_verified_source_immutable"
 BEFORE UPDATE OR DELETE
 ON public."MarketplaceVerifiedTransaction"
 FOR EACH ROW
 EXECUTE FUNCTION public."be08RejectSourceMutation"();

REVOKE ALL ON FUNCTION public."be08RejectSourceMutation"()
 FROM PUBLIC;


CREATE OR REPLACE FUNCTION public."marketplacePostVerifiedPaymentRealSchemaDraft"(
 p_tenant text,p_verified text
) RETURNS TABLE(disposition text,ledger_event_id text,journal_lines integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE v record; i record; prior record; rate integer; base bigint; commission bigint;
 seller bigint; event_id text; entries integer; debit_total numeric; credit_total numeric;
 snapshot jsonb; ev_snapshot jsonb;
BEGIN
 IF p_tenant IS NULL OR p_tenant !~ '^[A-Za-z0-9_-]{1,100}$'
 OR p_verified IS NULL OR p_verified !~ '^[A-Za-z0-9_-]{1,100}$' THEN
  RAISE EXCEPTION 'BE08_INVALID_ID' USING ERRCODE='22023'; END IF;
 -- Advisory lock serializes same verification even when the first row is absent.
 PERFORM pg_advisory_xact_lock(hashtextextended('be08:real:'||p_verified,0));
 SELECT * INTO v FROM public."MarketplaceVerifiedTransaction"
 WHERE "id"=p_verified AND "tenantId"=p_tenant FOR UPDATE;
 IF v."id" IS NULL OR v."provider" <> 'FLUTTERWAVE'
  OR v."verifiedAt" IS NULL OR v."amount" <= 0
  OR v."commissionSnapshot" IS NULL THEN
   RAISE EXCEPTION 'BE08_VERIFIED_EVIDENCE_REQUIRED' USING ERRCODE='42501'; END IF;
 SELECT * INTO i FROM public."MarketplacePaymentIntent"
 WHERE "id"=v."intentId" AND "tenantId"=p_tenant FOR UPDATE;
 IF i."id" IS NULL OR i."amount"<>v."amount" OR i."currency"<>v."currency"
 OR i."status" NOT IN ('PROCESSING','POSTED')
 OR i."commissionPolicyId" IS NULL OR i."commissionBaseAmount" IS NULL
 OR i."commissionRateBps" IS NULL OR i."commissionBaseKind" IS NULL
 OR i."commissionApprovedAt" IS NULL OR i."amount"<=0
 OR i."commissionBaseAmount"<0 OR i."commissionBaseAmount">i."amount"
 OR i."commissionRateBps" NOT BETWEEN 0 AND 10000
 OR i."countryCode"<>'RW' OR i."currency"<>'RWF' THEN
  RAISE EXCEPTION 'BE08_INTENT_POLICY_MISMATCH' USING ERRCODE='42501'; END IF;
 -- Snapshot equality is structural: no mutable policy lookup after approval.
 snapshot:=jsonb_build_object(
 'policyId',i."commissionPolicyId",'baseAmount',i."commissionBaseAmount"::text,
 'rateBps',i."commissionRateBps",'baseKind',i."commissionBaseKind",
 'approvedAt',to_char(i."commissionApprovedAt",'YYYY-MM-DD"T"HH24:MI:SS.MS'));
 IF v."commissionSnapshot"::jsonb IS DISTINCT FROM snapshot THEN
  RAISE EXCEPTION 'BE08_SNAPSHOT_MISMATCH' USING ERRCODE='42501'; END IF;

 -- WEB-05 custody is mandatory before either NEW or DUPLICATE ledger posting.
 -- This row is immutable, has a tenant-linked FK and can only be written by
 -- the restricted, provider-requery custody workflow. Never trust the
 -- verified-transaction row alone as proof of provider payment.
 IF NOT EXISTS (
   SELECT 1 FROM public."MarketplaceWeb05PaymentReceiptCustody" c
   WHERE c."tenantId"=p_tenant
     AND c."transactionId"=p_verified
     AND c."provider"='FLUTTERWAVE'
     AND c."providerTransactionId"=v."providerTransactionId"
     AND c."currency"=v."currency"
     AND c."amount"=v."amount"
     AND c."verificationMethod"='PROVIDER_REQUERY'
     AND c."releaseAuthorized"=false
     AND c."verifiedAt" IS NOT NULL
     AND c."payloadSha256" ~ '^[0-9a-f]{64}$'
 ) THEN
   RAISE EXCEPTION 'BE08_WEB05_PAYMENT_CUSTODY_REQUIRED' USING ERRCODE='42501';
 END IF;
 SELECT * INTO prior FROM public."MarketplaceLedgerEvent"
 WHERE "tenantId"=p_tenant AND "verifiedTransactionId"=p_verified;
 IF prior."id" IS NOT NULL THEN
  IF prior."requestId" IS DISTINCT FROM i."requestId"
  OR prior."currency" IS DISTINCT FROM i."currency"
  OR prior."countryCode" IS DISTINCT FROM i."countryCode"
  OR prior."status" IS DISTINCT FROM 'POSTED'
  OR prior."sourceSnapshot"::jsonb IS DISTINCT FROM snapshot THEN
   RAISE EXCEPTION 'BE08_EXISTING_POSTING_CONFLICT' USING ERRCODE='23505'; END IF;
  SELECT count(*)::integer,
  coalesce(sum("amount") FILTER(WHERE "side"='DEBIT'),0),
  coalesce(sum("amount") FILTER(WHERE "side"='CREDIT'),0)
  INTO entries,debit_total,credit_total FROM public."MarketplaceLedgerEntry"
  WHERE "tenantId"=p_tenant AND "eventId"=prior."id";
  IF entries<2 OR debit_total<>credit_total OR debit_total<>v."amount" THEN
   RAISE EXCEPTION 'BE08_EXISTING_JOURNAL_UNBALANCED'; END IF;
  RETURN QUERY SELECT 'DUPLICATE'::text,prior."id",entries;RETURN;
 END IF;
 IF i."status"<>'PROCESSING' THEN RAISE EXCEPTION 'BE08_NOT_READY'; END IF;
 IF i."commissionBaseKind" NOT IN ('ITEM_SUBTOTAL','GROSS')
 OR (i."commissionBaseKind"='GROSS' AND i."commissionBaseAmount"<>i."amount")
 THEN RAISE EXCEPTION 'BE08_INVALID_BASE'; END IF;
 commission:=floor((i."commissionBaseAmount"::numeric*i."commissionRateBps"+5000)/10000)::bigint;
 -- Fees are deliberately zero until a trusted, immutable fee source is integrated.
 -- Never represent unverified provider fees as collected or owed.
 IF commission<0 OR commission>v."amount" THEN RAISE EXCEPTION 'BE08_INVALID_ALLOCATION'; END IF;
 seller:=v."amount"-commission;
 event_id:='be08_'||p_verified;
 INSERT INTO public."MarketplaceLedgerEvent"(
 "id","tenantId","requestId","verifiedTransactionId","eventReference",
 "eventType","countryCode","currency","sourceSnapshot","status","postedAt")
 VALUES(event_id,p_tenant,i."requestId",p_verified,'verified_'||p_verified,
 'PLATFORM_PAYMENT_ALLOCATION',i."countryCode",i."currency",snapshot,'DRAFT',NULL);
 INSERT INTO public."MarketplaceLedgerEntry"("id","eventId","tenantId","accountCode","side","amount")
 VALUES('be08_dr_'||p_verified,event_id,p_tenant,'PROCESSOR_RECEIVABLE','DEBIT',v."amount");
 IF seller>0 THEN
 INSERT INTO public."MarketplaceLedgerEntry"("id","eventId","tenantId","accountCode","side","amount")
 VALUES('be08_seller_'||p_verified,event_id,p_tenant,'SELLER_PAYABLE_PENDING','CREDIT',seller); END IF;
 IF commission>0 THEN
 INSERT INTO public."MarketplaceLedgerEntry"("id","eventId","tenantId","accountCode","side","amount")
 VALUES('be08_comm_'||p_verified,event_id,p_tenant,'PLATFORM_COMMISSION_PENDING','CREDIT',commission); END IF;
 SELECT count(*)::integer,
 coalesce(sum("amount") FILTER(WHERE "side"='DEBIT'),0),
 coalesce(sum("amount") FILTER(WHERE "side"='CREDIT'),0)
 INTO entries,debit_total,credit_total FROM public."MarketplaceLedgerEntry"
 WHERE "tenantId"=p_tenant AND "eventId"=event_id;
 IF entries<2 OR debit_total<>credit_total OR debit_total<>v."amount" THEN
  RAISE EXCEPTION 'BE08_JOURNAL_IMBALANCE';END IF;

 UPDATE public."MarketplaceLedgerEvent"
 SET "status"='POSTED',
     "postedAt"=transaction_timestamp()
 WHERE "id"=event_id AND "tenantId"=p_tenant
   AND "status"='DRAFT';

 IF NOT FOUND THEN
  RAISE EXCEPTION 'BE08_POSTING_TRANSITION_FAILED';
 END IF;

 RETURN QUERY SELECT 'NEW'::text,event_id,entries;
END $fn$;


ALTER FUNCTION
 public."marketplacePostVerifiedPaymentRealSchemaDraft"(text,text)
 OWNER TO storvex_marketplace_ledger_owner;

REVOKE ALL ON FUNCTION
 public."marketplacePostVerifiedPaymentRealSchemaDraft"(text,text)
 FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
 public."marketplacePostVerifiedPaymentRealSchemaDraft"(text,text)
 TO be08_restricted_executor;

-- No login credentials, endpoint mounting, public posting grants
-- or live payment feature activation are provided by this contract.

-- Ensure runtime remains incapable of direct table access or function bypass.
DO $verify$
DECLARE t text; n integer;
BEGIN
 IF EXISTS (
  SELECT 1 FROM pg_roles WHERE rolname IN ('storvex_marketplace_ledger_owner','be08_restricted_executor')
    AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolinherit OR rolcreaterole OR rolcreatedb)
 ) THEN RAISE EXCEPTION 'BE08_ROLE_WEAKENED'; END IF;
 IF has_table_privilege('be08_restricted_executor','public."MarketplaceLedgerEvent"','INSERT') OR
    has_table_privilege('be08_restricted_executor','public."MarketplaceLedgerEntry"','INSERT') OR
    has_table_privilege('be08_restricted_executor','public."MarketplaceWeb05PaymentReceiptCustody"','SELECT') THEN
   RAISE EXCEPTION 'BE08_EXECUTOR_EXCESS_PRIVILEGES'; END IF;
 IF EXISTS (SELECT 1 FROM pg_catalog.pg_proc p
  CROSS JOIN LATERAL pg_catalog.aclexplode(
    coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) acl
  WHERE p.oid='public."marketplacePostVerifiedPaymentRealSchemaDraft"(text,text)'::pg_catalog.regprocedure
   AND acl.grantee=0 AND acl.privilege_type='EXECUTE') THEN
   RAISE EXCEPTION 'BE08_PUBLIC_EXECUTE'; END IF;
 IF NOT has_function_privilege('be08_restricted_executor','public."marketplacePostVerifiedPaymentRealSchemaDraft"(text,text)','EXECUTE') THEN
   RAISE EXCEPTION 'BE08_EXECUTOR_NO_FUNCTION_EXECUTE'; END IF;
 FOREACH t IN ARRAY ARRAY['MarketplaceLedgerEvent','MarketplaceLedgerEntry'] LOOP
  SELECT count(*) INTO n FROM pg_catalog.pg_policies
  WHERE schemaname='public' AND tablename=t AND permissive='PERMISSIVE'
    AND roles=ARRAY['storvex_marketplace_ledger_owner']::name[];
  IF n<>(CASE WHEN t='MarketplaceLedgerEvent' THEN 3 ELSE 2 END)
  THEN RAISE EXCEPTION 'BE08_UNEXPECTED_LEDGER_RLS: %',t; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_auth_members am JOIN pg_roles r ON r.oid=am.roleid
  WHERE r.rolname IN ('storvex_marketplace_ledger_owner','be08_restricted_executor')) THEN
  RAISE EXCEPTION 'BE08_ROLE_MEMBERSHIP_UNREVIEWED'; END IF;
 RAISE NOTICE 'PASS: function-only executor, forced RLS, no login or inherited privileges';
END $verify$;
