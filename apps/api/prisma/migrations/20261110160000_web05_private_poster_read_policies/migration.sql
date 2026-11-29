-- STORVEX WEB-05 / LOCAL DURABLE PRIVATE POSTER READ BOUNDARY
-- No login grants, no finance release, no provider calls, no write permissions.
DO $guard$
DECLARE c record; f regprocedure;
BEGIN
 IF current_database() <> 'storvex_local' THEN RAISE EXCEPTION 'WEB05_LOCAL_ONLY'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='storvex_marketplace_ledger_owner'
   AND NOT rolcanlogin AND NOT rolbypassrls AND NOT rolsuper)
 THEN RAISE EXCEPTION 'WEB05_PRIVATE_OWNER_INVALID'; END IF;
 IF EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.roleid
   WHERE r.rolname='storvex_marketplace_ledger_owner')
 THEN RAISE EXCEPTION 'WEB05_PRIVATE_OWNER_ROLE_HAS_MEMBERS'; END IF;
 f:=to_regprocedure('public."marketplaceWeb05PostPrivateAdjustment"(text,text,text)');
 IF f IS NULL THEN RAISE EXCEPTION 'WEB05_POSTER_MISSING'; END IF;
 IF has_function_privilege('be08_restricted_executor',f,'EXECUTE') OR
    has_function_privilege('storvex_web05_adjustment_custody_owner',f,'EXECUTE') OR
    EXISTS (SELECT 1 FROM pg_proc p CROSS JOIN LATERAL
      aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      WHERE p.oid=f AND a.grantee=0 AND a.privilege_type='EXECUTE')
 THEN RAISE EXCEPTION 'WEB05_PRIVATE_POSTER_EXPOSED'; END IF;
 FOR c IN SELECT * FROM (VALUES
   ('MarketplaceCommissionPolicy'),('MarketplaceSettlementItem')
 ) AS x(table_name) LOOP
   IF NOT EXISTS (SELECT 1 FROM pg_class cl
      WHERE cl.oid=format('public.%I',c.table_name)::regclass
        AND cl.relrowsecurity AND cl.relforcerowsecurity)
   THEN RAISE EXCEPTION 'WEB05_FORCE_RLS_REQUIRED: %',c.table_name; END IF;
   IF NOT has_table_privilege('storvex_marketplace_ledger_owner',
     format('public.%I',c.table_name),'SELECT')
   THEN RAISE EXCEPTION 'WEB05_SELECT_PRIVILEGE_MISSING: %',c.table_name; END IF;
   IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
     AND tablename=c.table_name
     AND 'storvex_marketplace_ledger_owner'=ANY(roles::text[]))
   THEN RAISE EXCEPTION 'WEB05_LEDGER_OWNER_POLICY_ALREADY_EXISTS: %',c.table_name; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public'
  AND (tablename='MarketplaceCommissionPolicy' AND policyname='web05_private_approved_5pct_read'
       OR tablename='MarketplaceSettlementItem' AND policyname='web05_private_settlement_item_read'))
 THEN RAISE EXCEPTION 'WEB05_POLICY_NAME_CONFLICT'; END IF;
END $guard$;

CREATE POLICY web05_private_approved_5pct_read
 ON public."MarketplaceCommissionPolicy" AS PERMISSIVE FOR SELECT
 TO storvex_marketplace_ledger_owner
 USING (status='APPROVED' AND "rateBps"=500
  AND "countryCode"='RW' AND currency='RWF'
  AND "commissionBase"='ITEM_SUBTOTAL' AND "cancelledAt" IS NULL);
CREATE POLICY web05_private_settlement_item_read
 ON public."MarketplaceSettlementItem" AS PERMISSIVE FOR SELECT
 TO storvex_marketplace_ledger_owner USING (true);

DO $verify$
BEGIN
 IF has_function_privilege('be08_restricted_executor',
  'public."marketplaceWeb05PostPrivateAdjustment"(text,text,text)','EXECUTE')
 THEN RAISE EXCEPTION 'WEB05_POSTER_RUNTIME_GRANT'; END IF;
 RAISE NOTICE 'PASS: two durable RLS SELECT policies installed for private NOLOGIN poster only';
END $verify$;
