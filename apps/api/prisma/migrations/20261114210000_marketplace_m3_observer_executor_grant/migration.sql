-- M3 TEST observer: separate least-privilege login, no direct evidence writes.
-- Role has NO PASSWORD until explicitly provisioned by a local operator.
-- This migration grants no seller approval, checkout split, payout or ledger rights.
BEGIN;
DO $check$
BEGIN
 IF to_regprocedure('public."marketplaceM3CommitSellerProviderObservation"(text,text,text,text)') IS NULL
 THEN RAISE EXCEPTION 'M3_OBSERVER_WRITER_MISSING'; END IF;
 IF current_database() !~ '^storvex_m3_accept_[0-9_]+$' THEN
 RAISE EXCEPTION 'M3_OBSERVER_ISOLATED_ACCEPTANCE_ONLY'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='storvex_marketplace_m3_observer_test')
 THEN RAISE EXCEPTION 'M3_OBSERVER_ROLE_ALREADY_EXISTS'; END IF;
END $check$;
CREATE ROLE storvex_marketplace_m3_observer_test LOGIN NOINHERIT NOCREATEDB NOCREATEROLE NOSUPERUSER NOREPLICATION NOBYPASSRLS PASSWORD NULL;
DO $grant$
BEGIN
 EXECUTE format('GRANT CONNECT ON DATABASE %I TO storvex_marketplace_m3_observer_test',current_database());
END $grant$;
GRANT USAGE ON SCHEMA public TO storvex_marketplace_m3_observer_test;
GRANT EXECUTE ON FUNCTION public."marketplaceM3CommitSellerProviderObservation"(text,text,text,text) TO storvex_marketplace_m3_observer_test;
REVOKE ALL ON TABLE public."MarketplaceSellerVerifiedAuthorityEvidence" FROM storvex_marketplace_m3_observer_test;
COMMIT;
