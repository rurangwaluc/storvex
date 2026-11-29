-- STORVEX WEB-05: staged adjustment expected-record read identity.
-- NOLOGIN, no password, no memberships, no custody INSERT/UPDATE, no function EXECUTE.
-- This migration DOES NOT activate refund/fee ingestion or approve a fee bearer.
DO $guard$
DECLARE t text; r record;
BEGIN
 IF current_database() <> 'storvex_local' THEN RAISE EXCEPTION 'WEB05_LOCAL_ONLY'; END IF;
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='storvex_web05_adjustment_ingest') THEN
   RAISE EXCEPTION 'WEB05_INGEST_ROLE_ALREADY_EXISTS_REVIEW_REQUIRED';
 END IF;
 FOREACH t IN ARRAY ARRAY['MarketplaceRefund','MarketplaceVerifiedTransaction','MarketplacePaymentIntent','MarketplaceCommissionPolicy'] LOOP
   IF NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.oid=to_regclass(format('public.%I',t)) AND c.relrowsecurity AND c.relforcerowsecurity) THEN
     RAISE EXCEPTION 'WEB05_FORCED_RLS_REQUIRED: %',t;
   END IF;
   IF EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=t AND p.policyname='web05_adjustment_expected_select') THEN
     RAISE EXCEPTION 'WEB05_POLICY_COLLISION: %',t;
   END IF;
   -- A restrictive SELECT/ALL policy targeted at PUBLIC could defeat this grant.
   IF EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=t AND p.permissive='RESTRICTIVE' AND p.cmd IN ('ALL','SELECT') AND 'public'=ANY(p.roles)) THEN
     RAISE EXCEPTION 'WEB05_UNREVIEWED_RESTRICTIVE_POLICY: %',t;
   END IF;
 END LOOP;
END $guard$;
CREATE ROLE storvex_web05_adjustment_ingest NOLOGIN NOINHERIT NOBYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
GRANT USAGE ON SCHEMA public TO storvex_web05_adjustment_ingest;
GRANT SELECT ON public."MarketplaceRefund", public."MarketplaceVerifiedTransaction", public."MarketplacePaymentIntent", public."MarketplaceCommissionPolicy" TO storvex_web05_adjustment_ingest;
CREATE POLICY web05_adjustment_expected_select ON public."MarketplaceRefund" FOR SELECT TO storvex_web05_adjustment_ingest USING (true);
CREATE POLICY web05_adjustment_expected_select ON public."MarketplaceVerifiedTransaction" FOR SELECT TO storvex_web05_adjustment_ingest USING (true);
CREATE POLICY web05_adjustment_expected_select ON public."MarketplacePaymentIntent" FOR SELECT TO storvex_web05_adjustment_ingest USING (true);
CREATE POLICY web05_adjustment_expected_select ON public."MarketplaceCommissionPolicy" FOR SELECT TO storvex_web05_adjustment_ingest USING (true);
DO $check$
DECLARE t text; c int; role record;
BEGIN
 SELECT rolcanlogin,rolsuper,rolbypassrls,rolinherit INTO role FROM pg_roles WHERE rolname='storvex_web05_adjustment_ingest';
 IF role.rolcanlogin OR role.rolsuper OR role.rolbypassrls OR role.rolinherit THEN RAISE EXCEPTION 'WEB05_ROLE_PRIVILEGE_INVALID'; END IF;
 IF EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.roleid OR r.oid=m.member WHERE r.rolname='storvex_web05_adjustment_ingest') THEN RAISE EXCEPTION 'WEB05_ROLE_MEMBERSHIP_FORBIDDEN'; END IF;
 FOREACH t IN ARRAY ARRAY['MarketplaceRefund','MarketplaceVerifiedTransaction','MarketplacePaymentIntent','MarketplaceCommissionPolicy'] LOOP
  IF NOT has_table_privilege('storvex_web05_adjustment_ingest',format('public.%I',t),'SELECT') THEN RAISE EXCEPTION 'WEB05_SELECT_ABSENT: %',t; END IF;
  IF has_table_privilege('storvex_web05_adjustment_ingest',format('public.%I',t),'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN RAISE EXCEPTION 'WEB05_WRITE_PRIVILEGE_PRESENT: %',t; END IF;
 END LOOP;
 IF has_table_privilege('storvex_web05_adjustment_ingest','public."MarketplaceWeb05RefundCustody"','INSERT') OR has_table_privilege('storvex_web05_adjustment_ingest','public."MarketplaceWeb05ProviderFeeCustody"','INSERT') THEN RAISE EXCEPTION 'WEB05_CUSTODY_WRITE_FORBIDDEN'; END IF;
 RAISE NOTICE 'PASS: Staged adjustment expected loader role: NOLOGIN, four SELECT-only tables, forced RLS, no custody writes';
END $check$;
