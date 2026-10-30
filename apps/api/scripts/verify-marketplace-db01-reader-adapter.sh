#!/usr/bin/env bash
set -euo pipefail
umask 077

cd "$(dirname "$0")/../../.."

echo "=== STORVEX DB-01 / LIVE READER ADAPTER ==="
echo "=== DISPOSABLE DB / NO PRODUCTION CHANGES ==="

SQL="apps/api/src/modules/marketplace/marketplaceProtectedLedgerReadDraft.sql"
RUNNER="apps/api/scripts/verify-marketplace-financial-db01.sh"
DB="storvex_db01_adapter_acceptance"
OWNER="storvex_db01_adapter_acceptance_owner"
CALLER="storvex_marketplace_rls_test"

test -f "$SQL"
test -f "$RUNNER"
test -f apps/api/src/modules/marketplace/marketplaceProtectedLedgerReadDraft.js

TMP="$(mktemp -d)"
DB_CREATED=0
OWNER_CREATED=0

cleanup() {
  result=$?
  trap - EXIT
  unset DB01_PASSWORD DB01_DATABASE DB01_ROLE DB01_STAGE 2>/dev/null || true

  echo "=== CLEANUP ==="

  if [ "$DB_CREATED" = 1 ]; then
    sudo -u postgres dropdb --force "$DB" || result=1
  fi

  if [ "$OWNER_CREATED" = 1 ]; then
    sudo -u postgres psql -X -q -v ON_ERROR_STOP=1 \
      -d postgres -c "DROP ROLE \"$OWNER\"" || result=1
  fi

  rm -rf -- "$TMP"

  remaining="$(
    sudo -u postgres psql -X -At -d postgres \
      -c "SELECT
      (SELECT count(*) FROM pg_database WHERE datname='$DB') +
      (SELECT count(*) FROM pg_roles WHERE rolname='$OWNER')"
  )" || result=1

  if [ "${remaining:-unknown}" = 0 ]; then
    echo "PASS: Disposable database and owner absent."
  else
    echo "FAIL: Cleanup verification."
    result=1
  fi

  if [ "$result" = 0 ]; then
    echo "PASS: DB-01 live reader adapter acceptance."
  else
    echo "STOP: DB-01 integration failed."
  fi

  exit "$result"
}
trap cleanup EXIT

echo "=== PREFLIGHT ==="

test "$(git branch --show-current)" = \
  "fix/flutterwave-renewal-concurrency-2026-10-27"
test "$(git rev-parse --short HEAD)" = "b9d0511"
test -z "$(git diff --cached --name-only)"

test "$(
  sudo -u postgres psql -X -At -d postgres \
    -c "SELECT
    (SELECT count(*) FROM pg_database WHERE datname='$DB') +
    (SELECT count(*) FROM pg_roles WHERE rolname='$OWNER')"
)" = 0 || {
  echo "STOP: Disposable resource already exists."
  exit 1
}

sudo -u postgres psql -X -q -v ON_ERROR_STOP=1 \
  -d postgres <<'SQL'
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'storvex_marketplace_rls_test'
      AND rolcanlogin
      AND NOT rolsuper
      AND NOT rolbypassrls
  ) THEN
    RAISE EXCEPTION 'Restricted test role unavailable';
  END IF;
END
$$;
SQL

echo "=== CREATE ISOLATED DATABASE ==="

sudo -u postgres createdb -T template0 "$DB"
DB_CREATED=1

sudo -u postgres psql -X -q -v ON_ERROR_STOP=1 \
  -d postgres \
  -c "CREATE ROLE \"$OWNER\" NOLOGIN NOINHERIT"
OWNER_CREATED=1

sudo -u postgres psql -X -q -v ON_ERROR_STOP=1 \
  -d "$DB" <<'SQL'
CREATE TABLE public."StorvexAccount" (
  id text PRIMARY KEY,
  status text NOT NULL,
  "emailVerifiedAt" timestamp
);
CREATE TABLE public."StorvexAccountSession" (
  id text PRIMARY KEY,
  "accountId" text NOT NULL,
  "tokenId" text NOT NULL UNIQUE,
  "isRevoked" boolean NOT NULL DEFAULT false,
  "expiresAt" timestamp NOT NULL
);
CREATE TABLE public."Tenant" (
  id text PRIMARY KEY,
  status text NOT NULL
);
CREATE TABLE public."StorvexBusinessMembership" (
  id text PRIMARY KEY,
  "accountId" text NOT NULL,
  "tenantId" text NOT NULL,
  role text NOT NULL,
  status text NOT NULL
);
CREATE TABLE public."MarketplaceRequest" (
  id text NOT NULL,
  "tenantId" text NOT NULL,
  PRIMARY KEY(id,"tenantId")
);
CREATE TABLE public."MarketplaceLedgerEvent" (
  id text NOT NULL,
  "tenantId" text NOT NULL,
  "requestId" text NOT NULL,
  "eventReference" text NOT NULL,
  "eventType" text NOT NULL,
  currency text NOT NULL,
  status text NOT NULL,
  "postedAt" timestamp,
  "createdAt" timestamp NOT NULL,
  PRIMARY KEY(id,"tenantId")
);
CREATE TABLE public."MarketplaceLedgerEntry" (
  id text PRIMARY KEY,
  "eventId" text NOT NULL,
  "tenantId" text NOT NULL,
  "accountCode" text NOT NULL,
  side text NOT NULL,
  amount bigint NOT NULL
);

INSERT INTO public."StorvexAccount"
VALUES ('account-a','ACTIVE',now());

INSERT INTO public."Tenant"
VALUES ('tenant-a','ACTIVE'),('tenant-b','ACTIVE');

INSERT INTO public."StorvexAccountSession"
VALUES (
  'session-a','account-a',
  encode(sha256(convert_to(repeat('a',64),'UTF8')),'hex'),
  false,now()+interval '1 day'
);

INSERT INTO public."StorvexBusinessMembership"
VALUES ('member-a','account-a','tenant-a','OWNER','ACTIVE');

INSERT INTO public."MarketplaceRequest"
VALUES ('request-a','tenant-a'),('request-b','tenant-b');

INSERT INTO public."MarketplaceLedgerEvent"
VALUES
 ('event-a','tenant-a','request-a','ref-a',
  'SALE','RWF','POSTED',now(),now()),
 ('event-draft','tenant-a','request-a','ref-draft',
  'SALE','RWF','DRAFT',NULL,now());

INSERT INTO public."MarketplaceLedgerEntry"
VALUES
 ('entry-a1','event-a','tenant-a',
  'SELLER_PAYABLE','CREDIT',1000),
 ('entry-a2','event-a','tenant-a',
  'MARKETPLACE_CLEARING','DEBIT',1000),
 ('entry-draft','event-draft','tenant-a',
  'SELLER_PAYABLE','CREDIT',500);

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;

DO $$
DECLARE tab text;
BEGIN
  FOREACH tab IN ARRAY ARRAY[
    'StorvexAccount','StorvexAccountSession',
    'StorvexBusinessMembership','Tenant',
    'MarketplaceRequest','MarketplaceLedgerEvent',
    'MarketplaceLedgerEntry'
  ]
  LOOP
    EXECUTE format(
      'ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',tab
    );
    EXECUTE format(
      'ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',tab
    );
    EXECUTE format(
      'CREATE POLICY db01_select ON public.%I
       FOR SELECT TO storvex_db01_adapter_acceptance_owner
       USING (true)',tab
    );
  END LOOP;
END
$$;

GRANT USAGE,CREATE ON SCHEMA public
TO storvex_db01_adapter_acceptance_owner;

GRANT SELECT ON ALL TABLES IN SCHEMA public
TO storvex_db01_adapter_acceptance_owner;
SQL

echo "=== INSTALL EXISTING PROTECTED SQL ==="

python3 - "$SQL" "$TMP/install.sql" <<'PY'
from pathlib import Path
import sys

lines = Path(sys.argv[1]).read_text().rstrip().splitlines()

if (
    sum(x.strip() == "BEGIN;" for x in lines) != 1
    or sum(x.strip() == "ROLLBACK;" for x in lines) != 1
    or lines[-1].strip() != "ROLLBACK;"
):
    raise SystemExit("STOP: SQL transaction boundary changed")

source = "\n".join(lines)
if (
    "SECURITY DEFINER" not in source
    or "REVOKE ALL ON FUNCTION" not in source
):
    raise SystemExit("STOP: SQL security contract changed")

lines[-1] = """
ALTER FUNCTION
  public."marketplaceProtectedLedgerReadDraft"(text,text,text)
OWNER TO storvex_db01_adapter_acceptance_owner;

REVOKE CREATE ON SCHEMA public
FROM storvex_db01_adapter_acceptance_owner;

GRANT EXECUTE ON FUNCTION
  public."marketplaceProtectedLedgerReadDraft"(text,text,text)
TO storvex_marketplace_rls_test;

COMMIT;
"""

Path(sys.argv[2]).write_text("\n".join(lines) + "\n")
PY

sudo -u postgres psql -X -v ON_ERROR_STOP=1 \
  -d "$DB" -f - < "$TMP/install.sql"

echo "=== VERIFY SQL PRIVILEGES ==="

sudo -u postgres psql -X -q -v ON_ERROR_STOP=1 \
  -d "$DB" <<'SQL'
DO $$
DECLARE fn oid;
BEGIN
  fn :=
    'public."marketplaceProtectedLedgerReadDraft"(text,text,text)'
    ::regprocedure;

  IF (
    SELECT pg_get_userbyid(proowner)
    FROM pg_proc WHERE oid=fn
  ) <> 'storvex_db01_adapter_acceptance_owner' THEN
    RAISE EXCEPTION 'Wrong function owner';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_proc p
    CROSS JOIN LATERAL aclexplode(
      coalesce(p.proacl,acldefault('f',p.proowner))
    ) a
    WHERE p.oid=fn
      AND a.grantee=0
      AND a.privilege_type='EXECUTE'
  ) THEN
    RAISE EXCEPTION 'PUBLIC execution privilege';
  END IF;

  IF has_table_privilege(
    'storvex_marketplace_rls_test',
    'public."MarketplaceLedgerEvent"','SELECT'
  ) THEN
    RAISE EXCEPTION 'Direct ledger SELECT permitted';
  END IF;

  IF has_table_privilege(
    'storvex_db01_adapter_acceptance_owner',
    'public."StorvexAccountSession"','UPDATE'
  ) THEN
    RAISE EXCEPTION 'Reader owner can update sessions';
  END IF;

  IF NOT has_function_privilege(
    'storvex_marketplace_rls_test',fn,'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'Caller cannot execute reader';
  END IF;

  RAISE NOTICE 'PASS: Protected SQL privilege boundary';
END
$$;
SQL

echo "=== RESTRICTED PRISMA PASSWORD ==="
read -r -s -p "Restricted PostgreSQL test-role password: " DB01_PASSWORD
echo
test -n "$DB01_PASSWORD"

export DB01_PASSWORD
export DB01_DATABASE="$DB"
export DB01_ROLE="$CALLER"

run_stage() {
  export DB01_STAGE="$1"

  (
    cd apps/api

    node <<'JS'
"use strict";

const assert = require("node:assert/strict");
const { PrismaClient } = require("@prisma/client");
const {
  readProtectedLedgerDraft,
} = require("./src/modules/marketplace/marketplaceProtectedLedgerReadDraft");

const stage = process.env.DB01_STAGE;
const role = process.env.DB01_ROLE;
const database = process.env.DB01_DATABASE;
const password = process.env.DB01_PASSWORD;

const url =
  `postgresql://${encodeURIComponent(role)}:` +
  `${encodeURIComponent(password)}@127.0.0.1:5432/` +
  `${encodeURIComponent(database)}?schema=public&connection_limit=2`;

const prisma = new PrismaClient({
  datasources: { db: { url } },
  log: [],
});

const token = "a".repeat(64);

const request = (tx, overrides = {}) => ({
  tx,
  sessionToken: token,
  tenantId: "tenant-a",
  requestId: "request-a",
  ...overrides,
});

async function denied(tx, overrides = {}) {
  await assert.rejects(
    readProtectedLedgerDraft(request(tx, overrides)),
    error =>
      error?.code === "MARKETPLACE_PROTECTED_LEDGER_READ_DENIED"
  );
}

async function main() {
  await prisma.$connect();

  const identity = await prisma.$queryRaw`
    SELECT current_user::text AS "role",
           current_database()::text AS "database"
  `;

  assert.equal(identity[0].role, role);
  assert.equal(identity[0].database, database);

  if (stage === "authorized") {
    let directDenied = false;

    try {
      await prisma.$queryRaw`
        SELECT id FROM public."MarketplaceLedgerEvent" LIMIT 1
      `;
    } catch (error) {
      directDenied =
        error.code === "P2010" &&
        String(error.meta?.code) === "42501";
    }

    assert.equal(directDenied, true);
    console.log("PASS: Restricted Prisma direct SELECT denied.");

    const result = await prisma.$transaction(tx =>
      readProtectedLedgerDraft(request(tx))
    );

    assert.equal(result.reviewOnly, true);
    assert.equal(result.protectedFunctionCalled, true);
    assert.equal(result.returnedEntryCount, 2);
    assert.equal(result.authoritativeEvidenceVerified, false);
    assert.equal(result.concurrentRevocationVerified, false);
    assert.equal(result.settlementApprovalAllowed, false);
    assert.equal(result.payoutAllowed, false);
    assert.equal(result.financialOperationsEnabled, false);
    assert.equal(Object.isFrozen(result), true);

    console.log("PASS: Real ledger rows accepted by actual adapter.");

    // Separate transactions avoid relying on PostgreSQL
    // savepoints after failed statements.
    for (const overrides of [
      { tenantId: "tenant-b", requestId: "request-b" },
      { requestId: "request-b" },
      { sessionToken: "c".repeat(64) },
      { sessionToken: "invalid" },
      { requestId: "" },
    ]) {
      await prisma.$transaction(tx => denied(tx, overrides));
    }

    console.log("PASS: Cross-tenant, request and token denial.");
  } else if (
    ["revoked","suspended","inactive-tenant"].includes(stage)
  ) {
    await prisma.$transaction(tx => denied(tx));
    console.log(`PASS: ${stage} rejected by real adapter.`);
  } else {
    throw new Error("Unexpected test stage");
  }
}

main()
  .catch(error => {
    console.error(
      "FAIL: Adapter integration:",
      error.code || error.name || "UNKNOWN"
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
JS
  )
}

echo "=== AUTHORIZED + NEGATIVE TESTS ==="
run_stage authorized

echo "=== REVOKED SESSION ==="

sudo -u postgres psql -X -q -v ON_ERROR_STOP=1 \
  -d "$DB" <<'SQL'
UPDATE public."StorvexAccountSession"
SET "isRevoked"=true WHERE id='session-a';
SQL
run_stage revoked

echo "=== SUSPENDED MEMBERSHIP ==="

sudo -u postgres psql -X -q -v ON_ERROR_STOP=1 \
  -d "$DB" <<'SQL'
UPDATE public."StorvexAccountSession"
SET "isRevoked"=false WHERE id='session-a';

UPDATE public."StorvexBusinessMembership"
SET status='SUSPENDED' WHERE id='member-a';
SQL
run_stage suspended

echo "=== INACTIVE TENANT ==="

sudo -u postgres psql -X -q -v ON_ERROR_STOP=1 \
  -d "$DB" <<'SQL'
UPDATE public."StorvexBusinessMembership"
SET status='ACTIVE' WHERE id='member-a';

UPDATE public."Tenant"
SET status='SUSPENDED' WHERE id='tenant-a';
SQL
run_stage inactive-tenant

unset DB01_PASSWORD DB01_DATABASE DB01_ROLE DB01_STAGE

echo "=== EXISTING 101-TEST REGRESSIONS ==="
bash "$RUNNER"

echo "=== LIVE READER ADAPTER CHECKS COMPLETE ==="
echo "FINANCIAL OPERATIONS REMAIN DISABLED"
