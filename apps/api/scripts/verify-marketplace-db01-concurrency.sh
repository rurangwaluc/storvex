#!/usr/bin/env bash
set -euo pipefail
umask 077

cd "$(dirname "$0")/../../.."

DB="storvex_db01_concurrency_trial"
MIGRATION="apps/api/prisma/migrations/20261028150000_marketplace_financial_ledger/migration.sql"
AUTH="apps/api/src/modules/marketplace/marketplaceFinancialTransactionAuthorization.js"
RUNNER="apps/api/scripts/verify-marketplace-financial-db01.sh"

DB_CREATED=0

cleanup() {
  result=$?
  trap - EXIT

  echo
  echo "=== CLEANUP ==="

  if [ "$DB_CREATED" = 1 ]; then
    sudo -u postgres dropdb --force "$DB" || result=1
  fi

  remaining="$(
    sudo -u postgres psql -X -At -d postgres \
      -c "SELECT count(*) FROM pg_database WHERE datname='$DB'"
  )" || result=1

  if [ "${remaining:-unknown}" = 0 ]; then
    echo "PASS: Disposable database absent."
  else
    echo "FAIL: Disposable database cleanup."
    result=1
  fi

  if [ "$result" = 0 ]; then
    echo "PASS: DB-01 Gate 2 concurrency acceptance."
  else
    echo "STOP: DB-01 Gate 2 failed."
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
test -f "$AUTH"
test -f "$RUNNER"

grep -Fq 'FOR UPDATE OF a, s, m, t' "$AUTH" || {
  echo "STOP: Existing authorization lock contract changed."
  exit 1
}

test "$(
  sudo -u postgres psql -X -At -d postgres \
    -c "SELECT count(*) FROM pg_database WHERE datname='$DB'"
)" = 0 || {
  echo "STOP: Disposable database already exists."
  exit 1
}

echo "=== CREATE DISPOSABLE DATABASE ==="

sudo -u postgres createdb -T template0 "$DB"
DB_CREATED=1

echo "=== INSTALL AUTHORIZATION FIXTURES ==="

sudo -u postgres psql -X -q -v ON_ERROR_STOP=1 \
  -d "$DB" <<'SQL'

CREATE TABLE public."Tenant" (
  id text PRIMARY KEY,
  status text NOT NULL
);

CREATE TABLE public."MarketplaceRequest" (
  id text PRIMARY KEY,
  "tenantId" text NOT NULL
    REFERENCES public."Tenant"(id)
);

CREATE TABLE public."StorvexAccount" (
  id text PRIMARY KEY,
  status text NOT NULL,
  "emailVerifiedAt" timestamp
);

CREATE TABLE public."StorvexAccountSession" (
  id text PRIMARY KEY,
  "accountId" text NOT NULL
    REFERENCES public."StorvexAccount"(id),
  "tokenId" text NOT NULL UNIQUE,
  "isRevoked" boolean NOT NULL DEFAULT false,
  "revokedAt" timestamp,
  "expiresAt" timestamp NOT NULL
);

CREATE TABLE public."StorvexBusinessMembership" (
  id text PRIMARY KEY,
  "accountId" text NOT NULL
    REFERENCES public."StorvexAccount"(id),
  "tenantId" text NOT NULL
    REFERENCES public."Tenant"(id),
  role text NOT NULL,
  status text NOT NULL
);

INSERT INTO public."Tenant"
VALUES ('tenant-a','ACTIVE');

INSERT INTO public."MarketplaceRequest"
VALUES ('request-a','tenant-a');

INSERT INTO public."StorvexAccount"
VALUES ('account-a','ACTIVE',now());

INSERT INTO public."StorvexAccountSession"
VALUES (
  'session-a','account-a',
  repeat('a',64),false,NULL,
  now()+interval '1 day'
);

INSERT INTO public."StorvexBusinessMembership"
VALUES (
  'membership-a','account-a','tenant-a',
  'OWNER','ACTIVE'
);

SQL

echo "=== INSTALL UNMODIFIED LEDGER MIGRATION ==="

sudo -u postgres psql -X -v ON_ERROR_STOP=1 \
  -d "$DB" -f - < "$MIGRATION"

echo "=== PREPARE LEDGER FIXTURE ==="

sudo -u postgres psql -X -q -v ON_ERROR_STOP=1 \
  -d "$DB" <<'SQL'

INSERT INTO public."MarketplaceLedgerEvent"
(
  id,"tenantId","requestId","eventReference",
  "eventType","countryCode","currency"
)
VALUES (
  'event-a','tenant-a','request-a',
  'reference-a','SALE','RW','RWF'
);

INSERT INTO public."MarketplaceLedgerEntry"
(
  id,"eventId","tenantId","accountCode",
  side,amount
)
VALUES
(
  'entry-debit','event-a','tenant-a',
  'MARKETPLACE_CLEARING','DEBIT',1000
),
(
  'entry-credit','event-a','tenant-a',
  'SELLER_PAYABLE','CREDIT',1000
);

SQL

echo "=== RUN REAL TWO-CONNECTION CONCURRENCY TESTS ==="

python3 - "$DB" <<'PY'
import subprocess
import sys
import time

db = sys.argv[1]

BASE = [
    "sudo", "-u", "postgres",
    "psql", "-X", "-q", "-v", "ON_ERROR_STOP=1",
    "-d", db,
]

def query(sql, app=None, timeout=15):
    env = None
    if app:
        import os
        env = os.environ.copy()
        env["PGAPPNAME"] = app

    return subprocess.run(
        BASE + ["-At", "-c", sql],
        capture_output=True,
        text=True,
        env=env,
        timeout=timeout,
    )

def require_success(result, label):
    if result.returncode:
        raise RuntimeError(
            label + ": " + result.stderr.strip()
        )

def wait_for_sleep(app, worker):
    for _ in range(70):
        if worker.poll() is not None:
            out, err = worker.communicate()
            raise RuntimeError(
                "Lock holder exited early: " + err + out
            )

        state = query(
            "SELECT count(*) FROM pg_stat_activity "
            "WHERE application_name = '" + app + "' "
            "AND wait_event = 'PgSleep'"
        )

        require_success(state, "Inspect backend")

        if state.stdout.strip() == "1":
            return

        time.sleep(0.1)

    raise RuntimeError("Lock holder readiness timed out")

def run_race(name, holding_sql, competing_sql,
             expected_state, after_sql=None):
    app = "storvex_db01_" + name

    holder = subprocess.Popen(
        BASE + ["-At", "-c",
            "BEGIN; "
            "SET LOCAL statement_timeout = '12s'; "
            + "SET LOCAL application_name = '" + app + "'; "
            + holding_sql +
            "; SELECT pg_sleep(5); COMMIT;"
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        env=__import__("os").environ.copy(),
    )

    try:
        wait_for_sleep(app, holder)

        competing = query(
            "SET lock_timeout = '700ms'; " + competing_sql,
            timeout=8
        )

        if competing.returncode == 0:
            raise AssertionError(
                name + ": Competing operation was not blocked"
            )

        evidence = competing.stderr

        if expected_state not in evidence and (
            "lock timeout" not in evidence.lower()
            if expected_state == "55P03"
            else True
        ):
            raise AssertionError(
                name + ": Unexpected failure: " + evidence
            )

        stdout, stderr = holder.communicate(timeout=12)

        if holder.returncode:
            raise RuntimeError(
                name + ": Lock holder failed: " + stderr
            )

        if after_sql:
            final = query(after_sql)
            require_success(final, name + " final verification")

            if final.stdout.strip() != "1":
                raise AssertionError(
                    name + ": Final database state mismatch: " +
                    final.stdout
                )

        print("PASS:", name, "concurrent operation blocked")

    finally:
        if holder.poll() is None:
            holder.terminate()
            try:
                holder.communicate(timeout=3)
            except subprocess.TimeoutExpired:
                holder.kill()
                holder.communicate()

authorization = """
SELECT a.id
FROM public."StorvexAccount" a
JOIN public."StorvexAccountSession" s
  ON s."accountId" = a.id
JOIN public."StorvexBusinessMembership" m
  ON m."accountId" = a.id
JOIN public."Tenant" t
  ON t.id = m."tenantId"
WHERE a.id='account-a'
  AND s.id='session-a'
  AND m.id='membership-a'
  AND t.id='tenant-a'
  AND a.status='ACTIVE'
  AND s."isRevoked"=false
  AND m.status='ACTIVE'
  AND t.status='ACTIVE'
FOR UPDATE OF a,s,m,t
"""

run_race(
    "revocation",
    authorization,
    """UPDATE public."StorvexAccountSession"
       SET "isRevoked"=true,"revokedAt"=now()
       WHERE id='session-a'""",
    "55P03",
)

result = query("""
UPDATE public."StorvexAccountSession"
SET "isRevoked"=true,"revokedAt"=now()
WHERE id='session-a';
SELECT count(*) FROM public."StorvexAccountSession"
WHERE id='session-a' AND "isRevoked"=true
""")
require_success(result, "Commit session revocation")
assert result.stdout.strip() == "1"
print("PASS: Session revocation succeeds after lock release")

result = query("""
UPDATE public."StorvexAccountSession"
SET "isRevoked"=false,"revokedAt"=NULL
WHERE id='session-a'
""")
require_success(result, "Reset synthetic session")

run_race(
    "membership",
    authorization,
    """UPDATE public."StorvexBusinessMembership"
       SET status='SUSPENDED'
       WHERE id='membership-a'""",
    "55P03",
)

result = query("""
UPDATE public."StorvexBusinessMembership"
SET status='SUSPENDED'
WHERE id='membership-a';
SELECT count(*) FROM public."StorvexBusinessMembership"
WHERE id='membership-a' AND status='SUSPENDED'
""")
require_success(result, "Commit membership suspension")
assert result.stdout.strip() == "1"
print("PASS: Membership suspension succeeds after lock release")

result = query("""
UPDATE public."StorvexBusinessMembership"
SET status='ACTIVE'
WHERE id='membership-a'
""")
require_success(result, "Reset synthetic membership")

run_race(
    "tenant",
    authorization,
    """UPDATE public."Tenant"
       SET status='SUSPENDED'
       WHERE id='tenant-a'""",
    "55P03",
)

result = query("""
UPDATE public."Tenant"
SET status='SUSPENDED'
WHERE id='tenant-a';
SELECT count(*) FROM public."Tenant"
WHERE id='tenant-a' AND status='SUSPENDED'
""")
require_success(result, "Commit tenant suspension")
assert result.stdout.strip() == "1"
print("PASS: Tenant suspension succeeds after lock release")

posting = """
UPDATE public."MarketplaceLedgerEvent"
SET status='POSTED',"postedAt"=now()
WHERE id='event-a'
"""

late_entry = """
INSERT INTO public."MarketplaceLedgerEntry"
(id,"eventId","tenantId","accountCode",side,amount)
VALUES
('late-entry','event-a','tenant-a',
 'SELLER_PAYABLE','CREDIT',1)
"""

run_race(
    "ledger",
    posting,
    late_entry,
    "55P03",
)

after = query(late_entry)

if after.returncode == 0 or (
    "Posted marketplace ledger entries are immutable"
    not in after.stderr
):
    raise AssertionError(
        "Posted journal accepted a late entry"
    )

print("PASS: Post-commit entry insertion rejected")

final = query("""
SELECT count(*)
FROM public."MarketplaceLedgerEvent"
WHERE id='event-a' AND status='POSTED'
""")
require_success(final, "Final ledger state")
assert final.stdout.strip() == "1"

final = query("""
SELECT count(*)
FROM public."MarketplaceLedgerEntry"
WHERE "eventId"='event-a'
""")
require_success(final, "Final journal count")
assert final.stdout.strip() == "2"

print("PASS: Posted journal remained balanced and unchanged")
print("PASS: All four concurrency scenarios completed")
PY

echo "=== EXECUTE EXISTING DB-01 REGRESSIONS ==="

bash "$RUNNER"

echo "=== GATE 2 CHECKS COMPLETED ==="
echo "FINANCIAL OPERATIONS REMAIN DISABLED"
