-- STORVEX WEB-05: narrow transfer custody read for the private posting owner.
-- Does not authorize financial execution, payment, provider ingestion, refunds or payouts.
DO $pre$
DECLARE n integer;
BEGIN
 IF current_database() <> 'storvex_local' THEN RAISE EXCEPTION 'WEB05_LOCAL_ONLY'; END IF;
 IF to_regprocedure('public."marketplaceWeb05PostPrivateAdjustment"(text,text,text)') IS NULL
 THEN RAISE EXCEPTION 'WEB05_PRIVATE_POSTER_MISSING'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='storvex_marketplace_ledger_owner'
    AND NOT rolcanlogin AND NOT rolbypassrls AND NOT rolsuper)
 THEN RAISE EXCEPTION 'WEB05_INVALID_POSTER_OWNER'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace ns ON ns.oid=c.relnamespace
    WHERE ns.nspname='public' AND c.relname='MarketplaceWeb05TransferCustody'
      AND c.relrowsecurity AND c.relforcerowsecurity)
 THEN RAISE EXCEPTION 'WEB05_TRANSFER_FORCE_RLS_REQUIRED'; END IF;
 IF EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public'
  AND tablename='MarketplaceWeb05TransferCustody'
  AND policyname='web05_adjust_transfer_custody_read')
 THEN RAISE EXCEPTION 'WEB05_POLICY_ALREADY_EXISTS'; END IF;
 -- Reject unexpected policies that could silently widen custody reads.
 IF EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public'
  AND tablename='MarketplaceWeb05TransferCustody'
  AND policyname NOT IN ('web05_queue_transfer_custody_read', 'WEB05_writer_transfer_insert', 'WEB05_writer_transfer_select') )
 THEN RAISE EXCEPTION 'WEB05_TRANSFER_POLICIES_UNREVIEWED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public'
  AND tablename='MarketplaceWeb05TransferCustody'
  AND policyname='web05_queue_transfer_custody_read')
 THEN RAISE EXCEPTION 'WEB05_ORIGINAL_QUEUE_POLICY_MISSING'; END IF;
 IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
   AND tablename='MarketplaceWeb05TransferCustody'
   AND ('public'=ANY(roles) OR 'be08_restricted_executor'=ANY(roles)
    OR 'storvex_web05_custody_runtime'=ANY(roles)))
 THEN RAISE EXCEPTION 'WEB05_UNSAFE_TRANSFER_POLICY'; END IF;
 IF EXISTS (SELECT 1 FROM public."_prisma_migrations" WHERE migration_name='20261109230000_web05_transfer_custody_ledger_read')
 THEN RAISE EXCEPTION 'WEB05_MIGRATION_ALREADY_INSTALLED'; END IF;
END $pre$;
GRANT SELECT ON public."MarketplaceWeb05TransferCustody" TO storvex_marketplace_ledger_owner;
CREATE POLICY web05_adjust_transfer_custody_read
 ON public."MarketplaceWeb05TransferCustody"
 FOR SELECT TO storvex_marketplace_ledger_owner USING (true);
DO $audit$
DECLARE f oid;
BEGIN
 f:=to_regprocedure('public."marketplaceWeb05PostPrivateAdjustment"(text,text,text)');
 IF NOT has_table_privilege('storvex_marketplace_ledger_owner', 'public."MarketplaceWeb05TransferCustody"', 'SELECT')
 THEN RAISE EXCEPTION 'WEB05_POSTER_TRANSFER_READ_MISSING'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='be08_restricted_executor' AND
 has_table_privilege('be08_restricted_executor','public."MarketplaceWeb05TransferCustody"','SELECT'))
 THEN RAISE EXCEPTION 'WEB05_BE08_TRANSFER_ACCESS'; END IF;
 IF EXISTS (SELECT 1 FROM pg_catalog.pg_proc p
 JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
 CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
 WHERE n.nspname='public' AND p.proname='marketplaceWeb05PostPrivateAdjustment'
 AND a.grantee=0 AND a.privilege_type='EXECUTE')
 THEN RAISE EXCEPTION 'WEB05_PUBLIC_POSTER_EXECUTE'; END IF;
 IF has_function_privilege('be08_restricted_executor',f,'EXECUTE')
 THEN RAISE EXCEPTION 'WEB05_BE08_POSTER_EXECUTE'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='storvex_web05_custody_runtime')
 AND has_function_privilege('storvex_web05_custody_runtime',f,'EXECUTE')
 THEN RAISE EXCEPTION 'WEB05_CUSTODY_RUNTIME_POSTER_EXECUTE'; END IF;
 RAISE NOTICE 'PASS: transfer custody visible to private owner only; poster remains unreachable by runtimes';
END $audit$;
