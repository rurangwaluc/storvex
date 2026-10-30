#!/usr/bin/env bash
set -euo pipefail
umask 077

cd "$(dirname "$0")/../../.."

MIGRATION="apps/api/prisma/migrations/20261028150000_marketplace_financial_ledger/migration.sql"
RUNNER="apps/api/scripts/verify-marketplace-financial-db01.sh"
DB="storvex_db01_ledger_integrity_trial"
DB_CREATED=0

cleanup() {
  result=$?
  trap - EXIT

  echo "=== CLEANUP ==="

  if [ "$DB_CREATED" = 1 ]; then
    sudo -u postgres dropdb --force "$DB" || result=1
  fi

  remaining="$(
    sudo -u postgres psql -X -At -d postgres \
      -c "SELECT count(*) FROM pg_database WHERE datname='$DB'"
  )" || result=1

  if [ "${remaining:-unknown}" = 0 ]; then
    echo "PASS: Disposable ledger database absent."
  else
    echo "FAIL: Disposable database remains."
    result=1
  fi

  if [ "$result" = 0 ]; then
    echo "PASS: DB-01 Gate 1B ledger integrity."
  else
    echo "STOP: Gate 1B failed."
  fi

  exit "$result"
}
trap cleanup EXIT

echo "=== PREFLIGHT ==="

test "$(git branch --show-current)" = \
  "fix/flutterwave-renewal-concurrency-2026-10-27"

test "$(git rev-parse --short HEAD)" = "b9d0511"
test -z "$(git diff --cached --name-only)"
test -f "$MIGRATION"
test -f "$RUNNER"

test "$(
  sudo -u postgres psql -X -At -d postgres \
    -c "SELECT count(*) FROM pg_database WHERE datname='$DB'"
)" = 0 || {
  echo "STOP: Trial database already exists."
  exit 1
}

echo "=== CREATE DISPOSABLE DATABASE ==="

sudo -u postgres createdb -T template0 "$DB"
DB_CREATED=1

echo "=== PREPARE MINIMUM EXISTING PARENT TABLES ==="

sudo -u postgres psql -X -v ON_ERROR_STOP=1 \
  -d "$DB" -q <<'SQL'

CREATE TABLE public."Tenant" (
  id text PRIMARY KEY
);

CREATE TABLE public."MarketplaceRequest" (
  id text PRIMARY KEY,
  "tenantId" text NOT NULL
    REFERENCES public."Tenant"(id)
);

INSERT INTO public."Tenant"
VALUES ('tenant-a'), ('tenant-b');

INSERT INTO public."MarketplaceRequest"
VALUES
  ('request-a','tenant-a'),
  ('request-b','tenant-b');

SQL

echo "=== APPLY ACTUAL UNMODIFIED LEDGER MIGRATION ==="

sudo -u postgres psql -X -v ON_ERROR_STOP=1 \
  -d "$DB" -f - < "$MIGRATION"

echo "=== EXECUTE LEDGER INTEGRITY ACCEPTANCE ==="

sudo -u postgres psql -X -v ON_ERROR_STOP=1 \
  -d "$DB" <<'SQL'

SET search_path = pg_catalog, public;

CREATE FUNCTION pg_temp.expect_sqlstate(
  statement text,
  expected_state text
)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  actual_state text;
  rejected boolean := false;
BEGIN
  BEGIN
    EXECUTE statement;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS actual_state = RETURNED_SQLSTATE;

    IF actual_state <> expected_state THEN
      RAISE EXCEPTION
        'Expected SQLSTATE %, received %',
        expected_state, actual_state;
    END IF;

    rejected := true;
  END;

  IF NOT rejected THEN
    RAISE EXCEPTION
      'Unsafe SQL succeeded; expected rejection %',
      expected_state;
  END IF;
END
$$;

DO $$
DECLARE
  invalid_count integer;
  actual_count integer;
BEGIN
  SELECT count(*) INTO invalid_count
  FROM pg_class
  WHERE oid IN (
    'public."MarketplaceLedgerEvent"'::regclass,
    'public."MarketplaceLedgerEntry"'::regclass
  )
  AND relrowsecurity AND relforcerowsecurity;

  IF invalid_count <> 2 THEN
    RAISE EXCEPTION 'Ledger RLS/FORCE RLS missing';
  END IF;

  SELECT count(*) INTO actual_count
  FROM pg_trigger
  WHERE tgrelid IN (
    'public."MarketplaceLedgerEvent"'::regclass,
    'public."MarketplaceLedgerEntry"'::regclass
  )
  AND tgname IN (
    'marketplaceLedgerEventGuardTrigger',
    'marketplaceLedgerEntryGuardTrigger'
  )
  AND tgenabled IN ('O','A');

  IF actual_count <> 2 THEN
    RAISE EXCEPTION 'Ledger guards missing or disabled';
  END IF;

  RAISE NOTICE 'PASS: RLS, FORCE RLS, ledger triggers';
END
$$;

-- The postgres administrator is used here solely to
-- exercise database constraints and trigger behavior.
-- Restricted caller authorization is tested separately.

INSERT INTO public."MarketplaceLedgerEvent"
(id,"tenantId","requestId","eventReference","eventType",
 "countryCode","currency")
VALUES
('event-a','tenant-a','request-a','ref-a','SALE','RW','RWF');

INSERT INTO public."MarketplaceLedgerEntry"
(id,"eventId","tenantId","accountCode",side,amount)
VALUES
('entry-debit','event-a','tenant-a',
 'MARKETPLACE_CLEARING','DEBIT',1000);

-- Posting an unbalanced journal must fail.
SELECT pg_temp.expect_sqlstate(
  $q$UPDATE public."MarketplaceLedgerEvent"
     SET status='POSTED',"postedAt"=now()
     WHERE id='event-a'$q$,
  '23514'
);

INSERT INTO public."MarketplaceLedgerEntry"
(id,"eventId","tenantId","accountCode",side,amount)
VALUES
('entry-credit','event-a','tenant-a',
 'SELLER_PAYABLE','CREDIT',1000);

UPDATE public."MarketplaceLedgerEvent"
SET status='POSTED',"postedAt"=now()
WHERE id='event-a';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public."MarketplaceLedgerEvent"
    WHERE id='event-a'
      AND status='POSTED'
      AND "postedAt" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Balanced journal was not posted';
  END IF;

  RAISE NOTICE 'PASS: Unbalanced posting denied';
  RAISE NOTICE 'PASS: Balanced posting accepted';
END
$$;

-- A posted event is immutable.
SELECT pg_temp.expect_sqlstate(
  $q$UPDATE public."MarketplaceLedgerEvent"
     SET "eventType"='MODIFIED'
     WHERE id='event-a'$q$,
  '23514'
);

SELECT pg_temp.expect_sqlstate(
  $q$DELETE FROM public."MarketplaceLedgerEvent"
     WHERE id='event-a'$q$,
  '23514'
);

-- Posted entries cannot be changed, deleted or extended.
SELECT pg_temp.expect_sqlstate(
  $q$UPDATE public."MarketplaceLedgerEntry"
     SET amount=2000 WHERE id='entry-credit'$q$,
  '23514'
);

SELECT pg_temp.expect_sqlstate(
  $q$DELETE FROM public."MarketplaceLedgerEntry"
     WHERE id='entry-credit'$q$,
  '23514'
);

SELECT pg_temp.expect_sqlstate(
  $q$INSERT INTO public."MarketplaceLedgerEntry"
     (id,"eventId","tenantId","accountCode",side,amount)
     VALUES ('late-entry','event-a','tenant-a',
             'SELLER_PAYABLE','CREDIT',1)$q$,
  '23514'
);

DO $$
BEGIN
  RAISE NOTICE 'PASS: Posted event and entries immutable';
END
$$;

-- Invalid entry amounts, sides and currencies.
INSERT INTO public."MarketplaceLedgerEvent"
(id,"tenantId","requestId","eventReference","eventType",
 "countryCode","currency")
VALUES
('event-draft','tenant-a','request-a','ref-draft',
 'SALE','RW','RWF');

SELECT pg_temp.expect_sqlstate(
  $q$INSERT INTO public."MarketplaceLedgerEntry"
     (id,"eventId","tenantId","accountCode",side,amount)
     VALUES ('zero-entry','event-draft','tenant-a',
             'SELLER_PAYABLE','CREDIT',0)$q$,
  '23514'
);

SELECT pg_temp.expect_sqlstate(
  $q$INSERT INTO public."MarketplaceLedgerEntry"
     (id,"eventId","tenantId","accountCode",side,amount)
     VALUES ('bad-side','event-draft','tenant-a',
             'SELLER_PAYABLE','UNKNOWN',100)$q$,
  '23514'
);

SELECT pg_temp.expect_sqlstate(
  $q$INSERT INTO public."MarketplaceLedgerEvent"
     (id,"tenantId","requestId","eventReference",
      "eventType","countryCode","currency")
     VALUES ('wrong-currency','tenant-a','request-a',
             'ref-wrong','SALE','RW','USD')$q$,
  '23514'
);

-- Duplicate financial event reference.
SELECT pg_temp.expect_sqlstate(
  $q$INSERT INTO public."MarketplaceLedgerEvent"
     (id,"tenantId","requestId","eventReference",
      "eventType","countryCode","currency")
     VALUES ('duplicate','tenant-a','request-a',
             'ref-a','SALE','RW','RWF')$q$,
  '23505'
);

-- Cross-tenant event-to-request relationship.
SELECT pg_temp.expect_sqlstate(
  $q$INSERT INTO public."MarketplaceLedgerEvent"
     (id,"tenantId","requestId","eventReference",
      "eventType","countryCode","currency")
     VALUES ('cross-event','tenant-a','request-b',
             'ref-cross','SALE','RW','RWF')$q$,
  '23503'
);

-- Cross-tenant entry-to-event relationship.
SELECT pg_temp.expect_sqlstate(
  $q$INSERT INTO public."MarketplaceLedgerEntry"
     (id,"eventId","tenantId","accountCode",side,amount)
     VALUES ('cross-entry','event-draft','tenant-b',
             'SELLER_PAYABLE','CREDIT',100)$q$,
  '23514'
);

DO $$
BEGIN
  RAISE NOTICE 'PASS: Amount, side, currency restrictions';
  RAISE NOTICE 'PASS: Duplicate reference rejected';
  RAISE NOTICE 'PASS: Cross-tenant relationships rejected';
END
$$;

-- Verify the restricted role cannot access the ledger.
DO $$
BEGIN
  IF has_table_privilege(
    'storvex_marketplace_rls_test',
    'public."MarketplaceLedgerEvent"','SELECT'
  ) OR has_table_privilege(
    'storvex_marketplace_rls_test',
    'public."MarketplaceLedgerEntry"','INSERT'
  ) THEN
    RAISE EXCEPTION 'Restricted caller has ledger privileges';
  END IF;

  RAISE NOTICE 'PASS: Restricted role lacks direct ledger privileges';
END
$$;

DO $$
DECLARE
  event_count integer;
  entry_count integer;
BEGIN
  SELECT count(*) INTO event_count
  FROM public."MarketplaceLedgerEvent";

  SELECT count(*) INTO entry_count
  FROM public."MarketplaceLedgerEntry";

  IF event_count <> 2 OR entry_count <> 2 THEN
    RAISE EXCEPTION
      'Unexpected persisted fixture counts %, %',
      event_count,entry_count;
  END IF;

  RAISE NOTICE 'PASS: Failed operations left no ledger mutations';
END
$$;

SQL

echo "=== VERIFY EXISTING FINANCIAL REGRESSIONS ==="

bash "$RUNNER"

echo "=== GATE 1B TEST EXECUTION COMPLETE ==="
echo "=== CLEANUP RUNS AUTOMATICALLY ==="
