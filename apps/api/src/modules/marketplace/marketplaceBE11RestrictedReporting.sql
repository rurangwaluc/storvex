-- STORVEX / BE-11 / RESTRICTED REPORTING
--
-- NOT A PRODUCTION MIGRATION.
-- Apply only inside an approved, disposable PostgreSQL test.
--
-- This role is NOT an HTTP user or tenant identity.
-- It must never be granted to storvex_user or an untrusted role.
-- The underlying function accepts a tenant parameter, so the
-- database role alone does not provide tenant authorization.
--
-- A separately reviewed backend adapter must authenticate and
-- revalidate tenant ownership before choosing the tenant argument.
--
-- No financial execution, queue claims or provider operations.

DO $role$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_roles
    WHERE rolname = 'storvex_be11_report_reader'
  ) THEN
    RAISE EXCEPTION 'BE11_REPORT_ROLE_ALREADY_EXISTS';
  END IF;

  CREATE ROLE storvex_be11_report_reader
    NOLOGIN
    NOSUPERUSER
    NOBYPASSRLS
    NOCREATEDB
    NOCREATEROLE
    NOINHERIT;
END
$role$;

REVOKE ALL ON FUNCTION
  public."marketplaceBE11ReadOperationalCounts"(text)
FROM PUBLIC;

GRANT USAGE ON SCHEMA public
TO storvex_be11_report_reader;

GRANT EXECUTE ON FUNCTION
  public."marketplaceBE11ReadOperationalCounts"(text)
TO storvex_be11_report_reader;

-- No table grants.
-- No CONNECT or LOGIN grant.
-- No membership granted to application roles.
-- No execution grant on claim/recovery/ledger functions.
