#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$HOME/Projects/storvex"
DIR=apps/api/src/modules/marketplace
SQL="$DIR/marketplaceBE09ProtectedCaseReview.sql"
CONTAINER=mossetech-external-financial-tests
DB="be09_cases_$(date +%s)_$$"
WORK="$(mktemp -d)"
CREATED=0
cleanup() {
  if [ "$CREATED" = 1 ]; then
    docker exec -u postgres "$CONTAINER" dropdb -U postgres --force --if-exists "$DB" >/dev/null 2>&1 || echo "WARNING: drop $DB manually"
  fi
  rm -rf "$WORK"
}
trap cleanup EXIT
[ "$(git branch --show-current)" = fix/flutterwave-renewal-concurrency-2026-10-27 ]
[ "$(git rev-parse --short HEAD)" = 530ae77 ]
[ -s "$SQL" ]
[ -s /tmp/storvex-be08-restricted-final.sh ]
[ "$(docker inspect -f '{{.State.Running}}' "$CONTAINER")" = true ]
psql_db() { docker exec -i -u postgres "$CONTAINER" psql -X -q -w -v ON_ERROR_STOP=1 -U postgres -d "$DB"; }
export DATABASE_URL=postgresql://localhost:5432/be09_schema_only
export DIRECT_URL="$DATABASE_URL"
unset SHADOW_DATABASE_URL
PRISMA="$PWD/apps/api/node_modules/.bin/prisma"
"$PRISMA" validate --schema apps/api/prisma/schema.prisma
"$PRISMA" migrate diff --from-empty --to-schema-datamodel apps/api/prisma/schema.prisma --script > "$WORK/schema.sql"
docker exec -u postgres "$CONTAINER" createdb -U postgres "$DB"
CREATED=1
psql_db < "$WORK/schema.sql"
python3 - "$WORK" <<'PY'
from pathlib import Path
import sys
out=Path(sys.argv[1]); s=Path('apps/api/prisma/migrations/20261028150000_marketplace_financial_ledger/migration.sql').read_text()
a='ALTER TABLE public."MarketplaceLedgerEvent"\n  ADD CONSTRAINT "MarketplaceLedgerEvent_status_check"'
b='CREATE FUNCTION public."marketplaceLedgerEventGuard"()'
assert s.count(a)==1 and s.count(b)==1
(out/'security.sql').write_text(s[s.index(a):s.index(b)])
(out/'guards.sql').write_text(s[s.index(b):])
seed=Path('/tmp/storvex-be08-restricted-final.sh').read_text()
a='cat > "$WORK/seed.sql" <<\'SQL\'\n'
assert seed.count(a)==1
(out/'seed.sql').write_text(seed.split(a,1)[1].split('\nSQL\n',1)[0]+'\n')
PY
psql_db < "$WORK/security.sql"
psql_db < "$WORK/guards.sql"
psql_db < "$DIR/marketplacePaymentIntentPolicyBoundDraft.sql"
psql_db < "$WORK/seed.sql"
psql_db < "$DIR/marketplaceLedgerProtectedOwnershipDraft.sql"
psql_db < "$DIR/marketplaceBE08RestrictedPostingAuthority.sql"
psql_db < "$DIR/marketplaceBE09FinancialCaseHistory.sql"
psql_db < "$DIR/marketplaceBE09FinancialLifecycleHistory.sql"
psql_db < "$SQL"
psql_db < "$DIR/marketplaceBE09SettlementHoldEnforcement.sql"
echo '=== BE09 CONCURRENT HOLD/SETTLEMENT LOCK ACCEPTANCE ==='
# Two separate PostgreSQL sessions exercise the actual row lock in both directions.
# All race-test financial writes are rolled back; no synthetic provider outcome is trusted.
psql_db <<'RACE_SETUP'
INSERT INTO public."MarketplaceSettlement"
 ("id","tenantId","settlementReference","idempotencyKey","currency","amount","status")
VALUES ('be09_race_settlement','be08_tenant','be09_race_settlement_ref',
 'be09_race_settlement_key','RWF',100,'DRAFT');
RACE_SETUP
export CONTAINER DB
python3 - <<'RACE_PY'
import os, subprocess
container, database = os.environ['CONTAINER'], os.environ['DB']
cmd = ['docker','exec','-i','-u','postgres',container,
       'psql','-X','-A','-t','-w','-v','ON_ERROR_STOP=1',
       '-U','postgres','-d',database]

def run(query):
    return subprocess.run(cmd,input=query,text=True,capture_output=True,timeout=12)

def hold(query):
    proc = subprocess.Popen(cmd,stdin=subprocess.PIPE,stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE,text=True,bufsize=1)
    assert proc.stdin is not None and proc.stdout is not None
    proc.stdin.write(query)
    proc.stdin.close()
    # psql emits a marker after it acquires the transaction lock.
    ready=False
    for line in proc.stdout:
        if 'BE09_LOCK_HELD' in line:
            ready=True
            break
    if not ready:
        raise AssertionError('Lock holder did not acquire transaction lock')
    return proc

def finish(proc):
    # Process is expected to finish after pg_sleep and transaction rollback.
    proc.wait(timeout=12)
    remaining=proc.stdout.read() if proc.stdout else ''
    err=proc.stderr.read() if proc.stderr else ''
    assert proc.returncode==0, (remaining,err)

# Hold first: creating a settlement item must wait, not race past a pending hold.
a=hold('''BEGIN;
SET LOCAL ROLE be08_restricted_executor;
SELECT disposition FROM public."marketplaceBE09RecordProtectedCaseReview"(
 'be08_tenant','be08_verified','be09_race_case_a','be09_race_ref_a','CHARGEBACK',100);
SELECT 'BE09_LOCK_HELD';
SELECT pg_sleep(2);
ROLLBACK;
''')
try:
    b=run('''SET lock_timeout='350ms';
INSERT INTO public."MarketplaceSettlementItem"
 ("id","tenantId","settlementId","transactionId","amount")
VALUES ('be09_race_item_a','be08_tenant','be09_race_settlement','be08_verified',100);
''')
    assert b.returncode != 0 and 'lock timeout' in b.stderr.lower(), (b.stdout,b.stderr)
finally:
    finish(a)

# Settlement item first: creating a new hold must wait on the same verified payment.
a=hold('''BEGIN;
INSERT INTO public."MarketplaceSettlementItem"
 ("id","tenantId","settlementId","transactionId","amount")
VALUES ('be09_race_item_b','be08_tenant','be09_race_settlement','be08_verified',100);
SELECT 'BE09_LOCK_HELD';
SELECT pg_sleep(2);
ROLLBACK;
''')
try:
    b=run('''BEGIN;
SET LOCAL lock_timeout='350ms';
SET LOCAL ROLE be08_restricted_executor;
SELECT disposition FROM public."marketplaceBE09RecordProtectedCaseReview"(
 'be08_tenant','be08_verified','be09_race_case_b','be09_race_ref_b','CHARGEBACK',100);
COMMIT;
''')
    assert b.returncode != 0 and 'lock timeout' in b.stderr.lower(), (b.stdout,b.stderr)
finally:
    finish(a)

assert run('''SELECT count(*) FROM public."MarketplaceBE09SettlementHold"
 WHERE "caseId" IN ('be09_race_case_a','be09_race_case_b');''').stdout.strip() == '0'
assert run('''SELECT count(*) FROM public."MarketplaceSettlementItem"
 WHERE "id" IN ('be09_race_item_a','be09_race_item_b');''').stdout.strip() == '0'
print('PASS: Both hold→settlement and settlement→hold concurrent locks enforced; no residual rows')
RACE_PY

echo '=== ROLE SECURITY + TENANT / IDEMPOTENCY / HOLD TESTS ==='
psql_db <<'SQL'
DO $$ BEGIN
  IF has_function_privilege('be08_untrusted', 'public."marketplaceBE09RecordProtectedCaseReview"(text,text,text,text,text,bigint)', 'EXECUTE')
   OR has_table_privilege('be08_restricted_executor', 'public."MarketplaceBE09SettlementHold"', 'INSERT')
  THEN RAISE EXCEPTION 'BE09_UNAUTHORIZED_FINANCIAL_ACCESS'; END IF;
END $$;
BEGIN;
SET LOCAL ROLE be08_restricted_executor;
DO $$ DECLARE d text; BEGIN
 SELECT disposition INTO d FROM public."marketplaceBE09RecordProtectedCaseReview"('be08_tenant','be08_verified','be09_case_1','case_reference_1','CHARGEBACK',2000);
 IF d IS DISTINCT FROM 'NEW' THEN RAISE EXCEPTION 'BE09_CASE_NEW_FAILED'; END IF;
 SELECT disposition INTO d FROM public."marketplaceBE09RecordProtectedCaseReview"('be08_tenant','be08_verified','be09_case_1','case_reference_1','CHARGEBACK',2000);
 IF d IS DISTINCT FROM 'DUPLICATE' THEN RAISE EXCEPTION 'BE09_CASE_IDEMPOTENCY_FAILED'; END IF;
 SELECT disposition INTO d FROM public."marketplaceBE09RecordReconciliationReview"('be08_tenant','be08_verified','be09_recon_1','FLUTTERWAVE','observed_reference_1',9000);
 IF d IS DISTINCT FROM 'NEW' THEN RAISE EXCEPTION 'BE09_RECON_NEW_FAILED'; END IF;
 SELECT disposition INTO d FROM public."marketplaceBE09RecordReconciliationReview"('be08_tenant','be08_verified','be09_recon_1','FLUTTERWAVE','observed_reference_1',9000);
 IF d IS DISTINCT FROM 'DUPLICATE' THEN RAISE EXCEPTION 'BE09_RECON_IDEMPOTENCY_FAILED'; END IF;
END $$;
COMMIT;
DO $$ BEGIN
 IF (SELECT count(*) FROM public."MarketplaceBE09SettlementHold" WHERE "caseId"='be09_case_1') <> 1
 OR (SELECT "status" FROM public."MarketplaceBE09ReconciliationDecision" WHERE "id"='be09_recon_1') <> 'MISMATCHED'
 OR (SELECT "independentlyVerified" FROM public."MarketplaceBE09ReconciliationDecision" WHERE "id"='be09_recon_1') <> false
 OR (SELECT count(*) FROM public."MarketplaceBE09CaseTransition" WHERE "caseId"='be09_case_1') <> 1
 THEN RAISE EXCEPTION 'BE09_REVIEW_HISTORY_MISMATCH'; END IF;
END $$;
SQL
# Failed calls must be rejected with specific errors and leave no rows.
if psql_db > "$WORK/foreign.out" 2>&1 <<'SQL'
BEGIN;
SET LOCAL ROLE be08_restricted_executor;
SELECT * FROM public."marketplaceBE09RecordProtectedCaseReview"('be08_foreign','be08_verified','be09_foreign_case','foreign_case_ref','DISPUTE',100);
COMMIT;
SQL
then echo 'FAIL: cross-tenant call succeeded'; exit 1; fi
grep -q BE09_CASE_TRANSACTION_DENIED "$WORK/foreign.out"
if psql_db > "$WORK/conflict.out" 2>&1 <<'SQL'
BEGIN;
SET LOCAL ROLE be08_restricted_executor;
SELECT * FROM public."marketplaceBE09RecordProtectedCaseReview"('be08_tenant','be08_verified','be09_case_2','case_reference_1','CHARGEBACK',100);
COMMIT;
SQL
then echo 'FAIL: changed idempotency accepted'; exit 1; fi
grep -q BE09_CASE_REFERENCE_CONFLICT "$WORK/conflict.out"
psql_db <<'SQL'
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM public."MarketplaceBE09FinancialCase" WHERE "id" IN ('be09_foreign_case','be09_case_2'))
 THEN RAISE EXCEPTION 'BE09_FAILED_REQUEST_LEFT_ROWS'; END IF;
END $$;
SQL
echo '=== BE09 HOLD ENFORCEMENT ==='
# Existing chargeback case creates a hold against be08_verified.
# Adding that transaction to any settlement must be rejected.
psql_db <<'SQL'
INSERT INTO public."MarketplaceSettlement"
 ("id","tenantId","settlementReference","idempotencyKey","currency","amount","status")
VALUES ('be09_hold_test_settlement','be08_tenant','be09_hold_settlement_ref',
 'be09_hold_idempotency','RWF',100,'DRAFT');
SQL
if psql_db > "$WORK/held-settlement.txt" 2>&1 <<'SQL'
INSERT INTO public."MarketplaceSettlementItem"
 ("id","tenantId","settlementId","transactionId","amount")
VALUES ('be09_held_item','be08_tenant','be09_hold_test_settlement','be08_verified',100);
SQL
then echo 'FAIL: Settlement item bypassed chargeback hold'; exit 1; fi
grep -q BE09_SETTLEMENT_BLOCKED_BY_HOLD "$WORK/held-settlement.txt"
psql_db <<'SQL'
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM public."MarketplaceSettlementItem" WHERE "id"='be09_held_item')
 THEN RAISE EXCEPTION 'BE09_FAILED_HOLD_ITEM_PERSISTED'; END IF;
 IF (SELECT COUNT(*) FROM public."MarketplaceBE09SettlementHold" WHERE "caseId"='be09_case_1')<>1
 THEN RAISE EXCEPTION 'BE09_HOLD_HISTORY_MISSING'; END IF;
END $$;
SQL
# Existing settlement approval lock must remain enabled, not replaced.
psql_db <<'SQL'
DO $$ BEGIN
 IF NOT EXISTS (
  SELECT 1 FROM pg_trigger
  WHERE tgrelid='public."MarketplaceSettlement"'::regclass
   AND tgname='BE09_settlement_approval_hold_gate' AND NOT tgisinternal
 ) THEN RAISE EXCEPTION 'BE09_APPROVAL_HOLD_TRIGGER_MISSING'; END IF;
END $$;
SQL
echo 'PASS: Protected review, settlement hold blocking, tenant isolation and audit.'

echo 'NOTE: Provider verification and the live settlement worker remain unimplemented.'
