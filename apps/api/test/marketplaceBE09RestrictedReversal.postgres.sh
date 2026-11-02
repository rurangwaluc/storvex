#!/usr/bin/env bash
set -euo pipefail
umask 077

cd "$HOME/Projects/storvex"

echo "=== BE-09 / REAL POSTGRESQL REVERSAL GATE ==="

CONTAINER="mossetech-external-financial-tests"
DIR="apps/api/src/modules/marketplace"
PRISMA="$PWD/apps/api/node_modules/.bin/prisma"
MIGRATION="apps/api/prisma/migrations/20261028150000_marketplace_financial_ledger/migration.sql"
DB="be09_accept_$(date +%s)_$$"
WORK="$(mktemp -d)"
CREATED=0

cleanup() {
  if [ "$CREATED" = 1 ]; then
    docker exec -u postgres "$CONTAINER" \
      dropdb -U postgres --force --if-exists "$DB" \
      >/dev/null 2>&1 || \
      echo "WARNING: Manual test DB cleanup required: $DB"
  fi
  rm -rf "$WORK"
}
trap cleanup EXIT

test -x "$PRISMA"
test "$(docker inspect -f '{{.State.Running}}' "$CONTAINER")" = true
test "$(docker inspect -f '{{.Config.Image}}' "$CONTAINER")" = postgres:17

psql_test() {
  docker exec -i -u postgres "$CONTAINER" \
    psql -X -q -w -v ON_ERROR_STOP=1 \
    -U postgres -d "$DB"
}

expect_failure() {
  local pattern="$1"
  local file="$2"

  if psql_test > "$file" 2>&1; then
    echo "FAIL: Expected PostgreSQL rejection: $pattern"
    exit 1
  fi

  if ! grep -q "$pattern" "$file"; then
    cat "$file"
    echo "FAIL: Unexpected PostgreSQL error"
    exit 1
  fi

  echo "PASS: $pattern"
}

echo "=== 1. BUILD REAL PRISMA SCHEMA ==="

(
  export DATABASE_URL="postgresql://localhost:5432/be09_schema_only"
  export DIRECT_URL="$DATABASE_URL"
  unset SHADOW_DATABASE_URL

  "$PRISMA" validate \
    --schema apps/api/prisma/schema.prisma

  "$PRISMA" migrate diff \
    --from-empty \
    --to-schema-datamodel apps/api/prisma/schema.prisma \
    --script > "$WORK/schema.sql"
)

test -s "$WORK/schema.sql"

docker exec -u postgres "$CONTAINER" \
  createdb -U postgres "$DB"
CREATED=1

psql_test < "$WORK/schema.sql"

echo "=== 2. RESTORE ORIGINAL SECURITY CONTRACTS ==="

python3 - "$MIGRATION" "$WORK" <<'PY'
from pathlib import Path
import sys

source = Path(sys.argv[1]).read_text()
out = Path(sys.argv[2])

security_start = (
    'ALTER TABLE public."MarketplaceLedgerEvent"\n'
    '  ADD CONSTRAINT "MarketplaceLedgerEvent_status_check"'
)
guard_start = 'CREATE FUNCTION public."marketplaceLedgerEventGuard"()'

assert source.count(security_start) == 1
assert source.count(guard_start) == 1

out.joinpath("ledger-security.sql").write_text(
    source[source.index(security_start):source.index(guard_start)]
)

out.joinpath("ledger-guards.sql").write_text(
    source[source.index(guard_start):]
)
PY

psql_test < "$WORK/ledger-security.sql"
psql_test < "$WORK/ledger-guards.sql"

psql_test < \
  "$DIR/marketplacePaymentIntentPolicyBoundDraft.sql"

echo "=== 3. REUSE VERIFIED BE-08 SYNTHETIC FIXTURE ==="

python3 - \
  /tmp/storvex-be08-restricted-final.sh \
  "$WORK/seed.sql" <<'PY'
from pathlib import Path
import sys

source = Path(sys.argv[1]).read_text()

start = 'cat > "$WORK/seed.sql" <<\'SQL\'\n'
assert source.count(start) == 1

body = source.split(start, 1)[1].split("\nSQL\n", 1)[0]

assert 'be08_verified' in body
assert 'be08_tenant' in body
assert 'be08_foreign' in body

Path(sys.argv[2]).write_text(body + "\n")
PY

psql_test < "$WORK/seed.sql"

psql_test < \
  "$DIR/marketplaceLedgerProtectedOwnershipDraft.sql"

psql_test < \
  "$DIR/marketplaceBE08RestrictedPostingAuthority.sql"

echo "=== 4. POST ORIGINAL VERIFIED PAYMENT ==="

psql_test <<'SQL'
BEGIN;
SET LOCAL ROLE be08_restricted_executor;

DO $$
DECLARE
  d text;
BEGIN
  SELECT disposition INTO d
  FROM public."marketplacePostVerifiedPaymentRealSchemaDraft"(
    'be08_tenant','be08_verified'
  );

  IF d IS DISTINCT FROM 'NEW' THEN
    RAISE EXCEPTION 'BE09_ORIGINAL_POSTING_FAILED';
  END IF;
END $$;

COMMIT;
SQL

echo "=== 5. INSTALL BE-09 REFUND EXECUTION CONTRACT ==="

psql_test < "$DIR/marketplaceBE09RefundReservation.sql"
psql_test < "$DIR/marketplaceBE09RestrictedReversal.sql"

echo "=== 6. SEED SYNTHETIC REFUND EVIDENCE ==="

psql_test <<'SQL'
BEGIN;

SELECT *
FROM public."marketplaceBE09ReserveRefundReview"(
  'be09_r1','be08_tenant','be08_verified','be09_ref1',2500
);

SELECT *
FROM public."marketplaceBE09ReserveRefundReview"(
  'be09_r2','be08_tenant','be08_verified','be09_ref2',7500
);

INSERT INTO public."MarketplaceBE09VerifiedRefundEvidence"
("id","tenantId","transactionId","reservationId",
 "provider","providerRefundId","amount","currency",
 "verifiedAt","evidence")
VALUES
('be09_e1','be08_tenant','be08_verified','be09_r1',
 'FLUTTERWAVE','synthetic_refund_1',2500,'RWF',
 transaction_timestamp(),'{"synthetic":true}'::jsonb),
('be09_e2','be08_tenant','be08_verified','be09_r2',
 'FLUTTERWAVE','synthetic_refund_2',7500,'RWF',
 transaction_timestamp(),'{"synthetic":true}'::jsonb);

COMMIT;
SQL

echo "=== 7. INJECT MID-REVERSAL FAILURE ==="

python3 - \
  "$DIR/marketplaceBE09RestrictedReversal.sql" \
  "$WORK/fault.sql" \
  "$WORK/restore.sql" <<'PY'
from pathlib import Path
import sys

s = Path(sys.argv[1]).read_text()

start = 'CREATE FUNCTION public."marketplaceBE09PostVerifiedReversal"('
end = 'ALTER FUNCTION\n public."marketplaceBE09PostVerifiedReversal"'

assert s.count(start) == 1
assert s.count(end) == 1

body = s[s.index(start):s.index(end)]
body = body.replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION', 1)

marker = '  IF commission_part>0 THEN'
assert body.count(marker) == 1

fault = body.replace(
    marker,
    "  RAISE EXCEPTION 'BE09_INJECTED_ROLLBACK';\n" + marker,
    1
)

Path(sys.argv[2]).write_text(fault)
Path(sys.argv[3]).write_text(body)
PY

psql_test < "$WORK/fault.sql"

expect_failure BE09_INJECTED_ROLLBACK \
  "$WORK/fault-result.txt" <<'SQL'
BEGIN;
SET LOCAL ROLE be08_restricted_executor;

SELECT *
FROM public."marketplaceBE09PostVerifiedReversal"(
  'be08_tenant','be09_e1'
);

COMMIT;
SQL

psql_test <<'SQL'
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public."MarketplaceLedgerEvent"
    WHERE "eventReference"='refund_be09_e1'
  ) OR EXISTS (
    SELECT 1
    FROM public."MarketplaceLedgerEntry"
    WHERE "eventId"='be09_rev_be09_e1'
  ) THEN
    RAISE EXCEPTION 'BE09_PARTIAL_REVERSAL_PERSISTED';
  END IF;

  RAISE NOTICE 'PASS: Atomic reversal rollback';
END $$;
SQL

psql_test < "$WORK/restore.sql"

echo "=== 8. EIGHT CONCURRENT REVERSES ==="

export CONTAINER DB

python3 - <<'PY'
from concurrent.futures import ThreadPoolExecutor
import subprocess
import os

container = os.environ["CONTAINER"]
database = os.environ["DB"]

sql = """
BEGIN;
SET LOCAL ROLE be08_restricted_executor;
SELECT disposition
FROM public."marketplaceBE09PostVerifiedReversal"(
  'be08_tenant','be09_e1'
);
COMMIT;
"""

def execute(_):
    p = subprocess.run(
        [
            "docker","exec","-i","-u","postgres",container,
            "psql","-X","-A","-t","-w",
            "-v","ON_ERROR_STOP=1",
            "-U","postgres","-d",database
        ],
        input=sql,
        text=True,
        capture_output=True
    )

    if p.returncode != 0:
        raise RuntimeError(p.stderr)

    result = [
        x.strip()
        for x in p.stdout.splitlines()
        if x.strip() in ("NEW","DUPLICATE")
    ]

    if len(result) != 1:
        raise RuntimeError(p.stdout)

    return result[0]

with ThreadPoolExecutor(max_workers=8) as pool:
    results = list(pool.map(execute, range(8)))

assert results.count("NEW") == 1, results
assert results.count("DUPLICATE") == 7, results

print("PASS: 8 concurrent reversals = 1 NEW + 7 DUPLICATE")
PY

echo "=== 9. TEST CROSS-TENANT AND MISSING EVIDENCE ==="

expect_failure BE09_VERIFIED_REFUND_REQUIRED \
  "$WORK/missing.txt" <<'SQL'
BEGIN;
SET LOCAL ROLE be08_restricted_executor;

SELECT *
FROM public."marketplaceBE09PostVerifiedReversal"(
  'be08_tenant','missing_evidence'
);

COMMIT;
SQL

expect_failure BE09_VERIFIED_REFUND_REQUIRED \
  "$WORK/tenant.txt" <<'SQL'
BEGIN;
SET LOCAL ROLE be08_restricted_executor;

SELECT *
FROM public."marketplaceBE09PostVerifiedReversal"(
  'be08_foreign','be09_e1'
);

COMMIT;
SQL

echo "=== 10. SETTLEMENT CONFLICT MUST BLOCK REVERSAL ==="

expect_failure BE09_SETTLEMENT_REVIEW_REQUIRED \
  "$WORK/settlement.txt" <<'SQL'
BEGIN;

INSERT INTO public."MarketplaceSettlement"
("id","tenantId","settlementReference",
 "idempotencyKey","currency","amount","status")
VALUES
('be09_settlement','be08_tenant','be09_settlement_ref',
 'be09_settlement_key','RWF',100,'DRAFT');

INSERT INTO public."MarketplaceSettlementItem"
("id","tenantId","settlementId","transactionId","amount")
VALUES
('be09_settlement_item','be08_tenant',
 'be09_settlement','be08_verified',100);

SET LOCAL ROLE be08_restricted_executor;

SELECT *
FROM public."marketplaceBE09PostVerifiedReversal"(
  'be08_tenant','be09_e2'
);

COMMIT;
SQL

echo "=== 11. COMPLETE FULL REFUND IN TWO PARTS ==="

psql_test <<'SQL'
BEGIN;
SET LOCAL ROLE be08_restricted_executor;

DO $$
DECLARE
  d text;
BEGIN
  SELECT disposition INTO d
  FROM public."marketplaceBE09PostVerifiedReversal"(
    'be08_tenant','be09_e2'
  );

  IF d IS DISTINCT FROM 'NEW' THEN
    RAISE EXCEPTION 'BE09_SECOND_REVERSAL_FAILED';
  END IF;
END $$;

COMMIT;
SQL

echo "=== 12. VERIFY BALANCED IMMUTABLE FINANCIAL HISTORY ==="

psql_test <<'SQL'
DO $$
DECLARE
  gross numeric;
  seller numeric;
  commission numeric;
  debits numeric;
  credits numeric;
  n integer;
BEGIN
  SELECT
    COALESCE(SUM(("sourceSnapshot"->>'amount')::numeric),0),
    COALESCE(SUM(("sourceSnapshot"->>'sellerReversal')::numeric),0),
    COALESCE(SUM(("sourceSnapshot"->>'commissionReversal')::numeric),0),
    count(*)
  INTO gross,seller,commission,n
  FROM public."MarketplaceLedgerEvent"
  WHERE "tenantId"='be08_tenant'
    AND "eventType"='VERIFIED_REFUND_REVERSAL'
    AND "status"='POSTED';

  IF gross<>10000 OR seller<>9500
     OR commission<>500 OR n<>2 THEN
    RAISE EXCEPTION
      'BE09_REVERSAL_TOTALS_FAILED: %, %, %, %',
      gross,seller,commission,n;
  END IF;

  SELECT
    COALESCE(SUM("amount") FILTER(
      WHERE "side"='DEBIT'),0),
    COALESCE(SUM("amount") FILTER(
      WHERE "side"='CREDIT'),0)
  INTO debits,credits
  FROM public."MarketplaceLedgerEntry"
  WHERE "eventId" IN (
    'be09_rev_be09_e1',
    'be09_rev_be09_e2'
  );

  IF debits<>10000 OR credits<>10000 THEN
    RAISE EXCEPTION 'BE09_UNBALANCED_REVERSALS';
  END IF;

  IF (
    SELECT count(*)
    FROM public."MarketplaceLedgerEvent"
    WHERE "verifiedTransactionId"='be08_verified'
      AND "status"='POSTED'
  )<>1 THEN
    RAISE EXCEPTION 'BE09_ORIGINAL_POSTING_CHANGED';
  END IF;

  RAISE NOTICE
    'PASS: Two balanced reversals, original posting preserved';
END $$;
SQL

echo "=== 13. BACKEND REGRESSIONS ==="

node --test \
  apps/api/test/marketplaceBE09RestrictedReversal.test.js \
  apps/api/test/marketplaceBE09FinancialDecisions.test.js \
  apps/api/test/marketplaceBE09RefundReservation.test.js \
  apps/api/test/marketplaceBE09FinancialCaseHistory.test.js \
  apps/api/test/marketplaceBE09FinancialLifecycleHistory.test.js \
  apps/api/test/marketplaceBE08RestrictedPostingAuthority.test.js \
  apps/api/test/marketplaceLedgerAccounting.test.js \
  apps/api/test/marketplaceSettlementIntegrity.test.js \
  apps/api/test/marketplaceVerifiedPostingExecutor.test.js

echo "=== BE-09 POSTGRESQL ACCEPTANCE PASSED ==="
echo "Synthetic evidence only / financial operations disabled"
