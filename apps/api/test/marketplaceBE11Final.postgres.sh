#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$HOME/Projects/storvex"
D=apps/api/src/modules/marketplace
CONTAINER=mossetech-external-financial-tests
DB="be11_integrated_$(date +%s)_$$"
WORK="$(mktemp -d)"; CREATED=0; CREATED_ROLE=0
cleanup(){
 if [ "$CREATED" = 1 ]; then docker exec -u postgres "$CONTAINER" dropdb -U postgres --force --if-exists "$DB" >/dev/null 2>&1 || echo "WARNING: test DB cleanup needed: $DB"; fi
 if [ "$CREATED_ROLE" = 1 ]; then docker exec -u postgres "$CONTAINER" psql -X -q -v ON_ERROR_STOP=1 -U postgres -d postgres -c 'DROP ROLE IF EXISTS be09_trusted_evidence_worker' >/dev/null 2>&1 || echo 'WARNING: test role cleanup needed'; fi
 rm -rf "$WORK"
}
trap cleanup EXIT
[ "$(docker inspect -f '{{.State.Running}}' "$CONTAINER")" = true ]
[ -s /tmp/storvex-be08-restricted-final.sh ]
PSQL(){ docker exec -i -u postgres "$CONTAINER" psql -X -q -w -v ON_ERROR_STOP=1 -U postgres -d "$DB"; }
export DATABASE_URL=postgresql://localhost:5432/be09_integrated_schema_only
export DIRECT_URL="$DATABASE_URL"; unset SHADOW_DATABASE_URL
PRISMA="$PWD/apps/api/node_modules/.bin/prisma"
"$PRISMA" validate --schema apps/api/prisma/schema.prisma
"$PRISMA" migrate diff --from-empty --to-schema-datamodel apps/api/prisma/schema.prisma --script > "$WORK/schema.sql"
docker exec -u postgres "$CONTAINER" createdb -U postgres "$DB"; CREATED=1
PSQL < "$WORK/schema.sql"
python3 - "$WORK" <<'PY'
from pathlib import Path
import sys
out=Path(sys.argv[1]); s=Path('apps/api/prisma/migrations/20261028150000_marketplace_financial_ledger/migration.sql').read_text()
a='ALTER TABLE public."MarketplaceLedgerEvent"\n  ADD CONSTRAINT "MarketplaceLedgerEvent_status_check"';b='CREATE FUNCTION public."marketplaceLedgerEventGuard"()'
assert s.count(a)==1 and s.count(b)==1
(out/'security.sql').write_text(s[s.index(a):s.index(b)])
(out/'guards.sql').write_text(s[s.index(b):])
seed=Path('/tmp/storvex-be08-restricted-final.sh').read_text();marker='cat > "$WORK/seed.sql" <<\'SQL\'\n';assert seed.count(marker)==1
(out/'seed.sql').write_text(seed.split(marker,1)[1].split('\nSQL\n',1)[0]+'\n')
PY
PSQL < "$WORK/security.sql"; PSQL < "$WORK/guards.sql"
PSQL < "$D/marketplacePaymentIntentPolicyBoundDraft.sql"; PSQL < "$WORK/seed.sql"
PSQL < "$D/marketplaceLedgerProtectedOwnershipDraft.sql"
PSQL < "$D/marketplaceBE08RestrictedPostingAuthority.sql"
PSQL <<'SQL'
BEGIN;
SET LOCAL ROLE be08_restricted_executor;
SELECT disposition FROM public."marketplacePostVerifiedPaymentRealSchemaDraft"('be08_tenant','be08_verified');
COMMIT;
SQL
PSQL < "$D/marketplaceBE09FinancialCaseHistory.sql"
PSQL < "$D/marketplaceBE09FinancialLifecycleHistory.sql"
PSQL < "$D/marketplaceBE09ProtectedCaseReview.sql"
PSQL < "$D/marketplaceBE09SettlementHoldEnforcement.sql"
PSQL < "$D/marketplaceBE09ProviderCustody.sql"
if ! docker exec -u postgres "$CONTAINER" psql -X -A -t -U postgres -d postgres -c "SELECT 1 FROM pg_roles WHERE rolname='be09_trusted_evidence_worker'" | grep -qx 1; then
 docker exec -u postgres "$CONTAINER" psql -X -q -v ON_ERROR_STOP=1 -U postgres -d postgres -c 'CREATE ROLE be09_trusted_evidence_worker NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE'; CREATED_ROLE=1
fi
PSQL < "$D/marketplaceBE09ProtectedCustodyWriter.sql"
PSQL < "$D/marketplaceBE09ProtectedChargeback.sql"
PSQL < "$D/marketplaceBE09ProtectedCloseout.sql"
PSQL < "$D/marketplaceBE10ProtectedDryRun.sql"
PSQL < "$D/marketplaceBE10OperationalCloseout.sql"
echo '=== BE10 / RESTRICTED PERMISSIONS AND SYNTHETIC CUSTODY ==='
PSQL <<'BE10_SETUP'
DO $$ BEGIN
 IF has_function_privilege('be08_restricted_executor','public."marketplaceBE10ReserveDryRun"(text,text,text,text,text,bigint)','EXECUTE')
 OR has_function_privilege('be08_untrusted','public."marketplaceBE10ReserveDryRun"(text,text,text,text,text,bigint)','EXECUTE')
 OR has_table_privilege('be08_restricted_executor','public."MarketplaceBE10EligibilityEvidence"','INSERT')
 OR has_table_privilege('be08_restricted_executor','public."MarketplaceBE10ReconciliationEvidence"','INSERT')
 THEN RAISE EXCEPTION 'BE10_UNTRUSTED_AUTHORITY'; END IF;
 IF (SELECT count(*) FROM pg_class WHERE relname IN ('MarketplaceBE10EligibilityEvidence','MarketplaceBE10ReconciliationEvidence','MarketplaceBE10DryRunReservation','MarketplaceBE10OrchestrationAudit') AND relrowsecurity AND relforcerowsecurity)<>4
 THEN RAISE EXCEPTION 'BE10_RLS_MISSING'; END IF;
END $$;
-- Synthetic test evidence inserted by isolated DB superuser ONLY.
INSERT INTO public."MarketplaceBE10EligibilityEvidence"("tenantId","sellerKycVerified","destinationVerified","providerMethodApproved","manualReviewCleared","evidenceReference","verifiedAt")
VALUES('be08_tenant',true,true,true,true,'be10_synthetic_kyc',transaction_timestamp());
INSERT INTO public."MarketplaceBE10ReconciliationEvidence"("id","tenantId","transactionId","verifiedAmount","currency","providerReference","evidenceReference","verifiedAt")
SELECT 'be10_rec','be08_tenant','be08_verified',v."amount",v."currency",v."providerTransactionId",'be10_synthetic_reconciliation',transaction_timestamp()
FROM public."MarketplaceVerifiedTransaction" v WHERE v."tenantId"='be08_tenant' AND v."id"='be08_verified';
-- Test-only execute permission, scoped to disposable DB.
GRANT EXECUTE ON FUNCTION public."marketplaceBE10ReserveDryRun"(text,text,text,text,text,bigint) TO be08_restricted_executor;
BE10_SETUP
PSQL <<'BE10_NEGATIVE'
DO $$ BEGIN
 BEGIN
  PERFORM * FROM public."marketplaceBE10ReserveDryRun"('foreign_tenant','be08_verified','be10_foreign','be10_foreign','be10_foreign',9500);
  RAISE EXCEPTION 'BE10_FOREIGN_TENANT_ACCEPTED';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 BEGIN
  PERFORM * FROM public."marketplaceBE10ReserveDryRun"('be08_tenant','be08_verified','be10_wrong','be10_wrong','be10_wrong',10000);
  RAISE EXCEPTION 'BE10_OVERPAYABLE_ACCEPTED';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
BE10_NEGATIVE
echo '=== BE10 / EIGHT CONCURRENT DRY-RUN RESERVATIONS ==='
export CONTAINER DB
python3 - <<'BE10_RACE'
from concurrent.futures import ThreadPoolExecutor
import subprocess,os
c=os.environ['CONTAINER'];db=os.environ['DB']
q="""BEGIN;
SET LOCAL ROLE be08_restricted_executor;
SELECT disposition FROM public."marketplaceBE10ReserveDryRun"('be08_tenant','be08_verified','be10_res_1','be10_ref_1','be10_key_1',9500);
COMMIT;"""
def f(_):
 p=subprocess.run(['docker','exec','-i','-u','postgres',c,'psql','-X','-A','-t','-w','-v','ON_ERROR_STOP=1','-U','postgres','-d',db],input=q,text=True,capture_output=True,timeout=25)
 if p.returncode: raise RuntimeError(p.stderr)
 out=[x.strip() for x in p.stdout.splitlines() if x.strip() in ('NEW','DUPLICATE')]
 if len(out)!=1: raise AssertionError(p.stdout)
 return out[0]
with ThreadPoolExecutor(max_workers=8) as pool: r=list(pool.map(f,range(8)))
assert r.count('NEW')==1 and r.count('DUPLICATE')==7,r
print('PASS: 1 NEW + 7 DUPLICATE')
BE10_RACE
PSQL <<'BE10_CHECK'
DO $$ DECLARE r record;BEGIN
 SELECT * INTO r FROM public."MarketplaceBE10DryRunReservation" WHERE "id"='be10_res_1';
 IF NOT FOUND OR r."amount"<>9500 OR r."status"<>'DRY_RUN_RESERVED' OR
 (SELECT count(*) FROM public."MarketplaceBE10OrchestrationAudit" WHERE "reservationId"='be10_res_1')<>1
 THEN RAISE EXCEPTION 'BE10_DRY_RUN_INTEGRITY_FAILED'; END IF;
 IF EXISTS(SELECT 1 FROM public."MarketplaceSettlement" WHERE "status" IN ('APPROVED','PROCESSING','COMPLETED'))
 THEN RAISE EXCEPTION 'BE10_APPROVED_PAYOUT_PRESENT'; END IF;
 IF has_function_privilege('be08_untrusted','public."marketplaceBE10ReserveDryRun"(text,text,text,text,text,bigint)','EXECUTE')
 THEN RAISE EXCEPTION 'BE10_UNTRUSTED_EXECUTE_ALLOWED'; END IF;
END $$;
BEGIN;
DO $$ BEGIN
 BEGIN
  UPDATE public."MarketplaceBE10DryRunReservation" SET "amount"=1 WHERE "id"='be10_res_1';
  RAISE EXCEPTION 'BE10_IMMUTABLE_UPDATE_ALLOWED';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
  DELETE FROM public."MarketplaceBE10OrchestrationAudit" WHERE "reservationId"='be10_res_1';
  RAISE EXCEPTION 'BE10_IMMUTABLE_DELETE_ALLOWED';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
END $$;
ROLLBACK;
BE10_CHECK
# Explicitly try same payment with a different idempotency key: must fail.
if PSQL > "$WORK/be10-conflict.txt" 2>&1 <<'BE10_CONFLICT'
BEGIN;
SET LOCAL ROLE be08_restricted_executor;
SELECT * FROM public."marketplaceBE10ReserveDryRun"('be08_tenant','be08_verified','be10_res_2','be10_ref_2','be10_key_2',9500);
COMMIT;
BE10_CONFLICT
then echo 'FAIL: BE10 double reservation accepted';exit 1;fi
grep -q BE10_RISK_OR_RESERVATION_CONFLICT "$WORK/be10-conflict.txt"
echo '=== BE10 / OPERATIONAL CLOSEOUT ACCEPTANCE ==='
PSQL <<'BE10_OP'
DO $$ BEGIN
 IF has_function_privilege('be08_untrusted','public."marketplaceBE10RecordOperationalDecision"(text,text,text,text,text,text,text)','EXECUTE')
 OR has_function_privilege('be08_restricted_executor','public."marketplaceBE10RecordOperationalDecision"(text,text,text,text,text,text,text)','EXECUTE')
 THEN RAISE EXCEPTION 'BE10_OPERATION_UNTRUSTED_EXECUTE'; END IF;
 IF NOT (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid='public."MarketplaceBE10OperationEvent"'::regclass)
 THEN RAISE EXCEPTION 'BE10_OPERATION_RLS_MISSING'; END IF;
END $$;
GRANT EXECUTE ON FUNCTION public."marketplaceBE10RecordOperationalDecision"(text,text,text,text,text,text,text) TO be08_restricted_executor;
BE10_OP
PSQL <<'BE10_OP_RUN'
BEGIN;
SET LOCAL ROLE be08_restricted_executor;
SELECT disposition FROM public."marketplaceBE10RecordOperationalDecision"('be08_tenant','be10_res_1','be10_op_1','be10_op_ref_1','MANUAL_REVIEW_REQUESTED','kyc_manual_review','operator_test');
SELECT disposition FROM public."marketplaceBE10RecordOperationalDecision"('be08_tenant','be10_res_1','be10_op_1','be10_op_ref_1','MANUAL_REVIEW_REQUESTED','kyc_manual_review','operator_test');
SELECT disposition FROM public."marketplaceBE10RecordOperationalDecision"('be08_tenant','be10_res_1','be10_op_2','be10_op_ref_2','RETRY_DEFERRED','awaiting_reconciliation','operator_test');
SELECT disposition FROM public."marketplaceBE10RecordOperationalDecision"('be08_tenant','be10_res_1','be10_op_3','be10_op_ref_3','RECONCILIATION_PENDING','no_independent_payout_receipt','operator_test');
COMMIT;
DO $$ BEGIN
 IF (SELECT COUNT(*) FROM public."MarketplaceBE10OperationEvent" WHERE "tenantId"='be08_tenant')<>3
 THEN RAISE EXCEPTION 'BE10_OPERATION_AUDIT_COUNT'; END IF;
 IF EXISTS(SELECT 1 FROM public."MarketplaceSettlement" WHERE "status" IN ('APPROVED','PROCESSING','COMPLETED'))
 THEN RAISE EXCEPTION 'BE10_OPERATION_ILLEGAL_APPROVAL'; END IF;
END $$;
BE10_OP_RUN
if PSQL > "$WORK/be10-operation-conflict.txt" 2>&1 <<'BE10_OP_CONFLICT'
BEGIN;SET LOCAL ROLE be08_restricted_executor;
SELECT * FROM public."marketplaceBE10RecordOperationalDecision"('be08_tenant','be10_res_1','be10_op_1','be10_op_ref_1','DRY_RUN_SIMULATED','conflicting_result','operator_test');
COMMIT;
BE10_OP_CONFLICT
then echo 'FAIL: BE10 conflicting retry accepted';exit 1;fi
grep -q BE10_OPERATION_IDEMPOTENCY_CONFLICT "$WORK/be10-operation-conflict.txt"
if PSQL > "$WORK/be10-operation-tenant.txt" 2>&1 <<'BE10_OP_TENANT'
BEGIN;SET LOCAL ROLE be08_restricted_executor;
SELECT * FROM public."marketplaceBE10RecordOperationalDecision"('foreign_tenant','be10_res_1','be10_foreign','be10_foreign_ref','MANUAL_REVIEW_REQUESTED','cross_tenant_denied','operator_test');
COMMIT;
BE10_OP_TENANT
then echo 'FAIL: BE10 cross-tenant operation accepted';exit 1;fi
grep -q BE10_OPERATION_RESERVATION_DENIED "$WORK/be10-operation-tenant.txt"
PSQL <<'BE10_OP_IMMUTABLE'
DO $$ BEGIN
 BEGIN
  UPDATE public."MarketplaceBE10OperationEvent" SET "reason"='tampered' WHERE "id"='be10_op_1';
  RAISE EXCEPTION 'BE10_MUTATION_ALLOWED';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 IF (SELECT count(*) FROM public."MarketplaceBE10OperationEvent" WHERE "id"='be10_op_1' AND "reason"='kyc_manual_review')<>1
 THEN RAISE EXCEPTION 'BE10_HISTORY_MUTATED'; END IF;
END $$;
BE10_OP_IMMUTABLE
echo 'PASS: BE10 operational decisions immutable, idempotent, tenant-bound, no payout'

echo 'PASS: BE10 protected DB acceptance (synthetic custody, no transfer)'
echo '=== BE11 / PROTECTED RECOVERY REVIEW ACCEPTANCE ==='
PSQL < "$D/marketplaceBE11ProtectedOperations.sql"
PSQL <<'BE11_SECURITY'
DO $$ BEGIN
 IF has_function_privilege('be08_untrusted','public."marketplaceBE11RecordRecoveryReview"(text,text,text,text,text,text,text,text,text,text)','EXECUTE')
 OR has_function_privilege('be08_restricted_executor','public."marketplaceBE11RecordRecoveryReview"(text,text,text,text,text,text,text,text,text,text)','EXECUTE')
 OR has_table_privilege('be08_restricted_executor','public."MarketplaceBE11RecoveryJob"','INSERT')
 OR has_table_privilege('be08_restricted_executor','public."MarketplaceBE11RecoveryDecision"','INSERT')
 THEN RAISE EXCEPTION 'BE11_UNTRUSTED_PRIVILEGE'; END IF;
 IF (SELECT count(*) FROM pg_class WHERE relname IN ('MarketplaceBE11RecoveryJob','MarketplaceBE11RecoveryDecision') AND relrowsecurity AND relforcerowsecurity)<>2
 THEN RAISE EXCEPTION 'BE11_RLS_FAILURE'; END IF;
END $$;
-- Disposable test database ONLY; no installation/runtime grants.
GRANT EXECUTE ON FUNCTION public."marketplaceBE11RecordRecoveryReview"(text,text,text,text,text,text,text,text,text,text) TO be08_restricted_executor;
BE11_SECURITY
PSQL <<'BE11_NEGATIVE'
DO $$ BEGIN
 BEGIN
  PERFORM * FROM public."marketplaceBE11RecordRecoveryReview"('foreign_tenant','be10_res_1','be10_op_2','be11_wrong_tenant','RETRY_REVIEW','be11_wrong_tenant_d','be11_wrong_tenant_ref','ACKNOWLEDGED','test_operator','TEST_REASON');
  RAISE EXCEPTION 'BE11_FOREIGN_TENANT_ACCEPTED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM * FROM public."marketplaceBE11RecordRecoveryReview"('be08_tenant','be10_res_1','be10_op_2','be11_wrong_kind','RECONCILIATION_REVIEW','be11_wrong_kind_d','be11_wrong_kind_ref','ACKNOWLEDGED','test_operator','TEST_REASON');
  RAISE EXCEPTION 'BE11_WRONG_KIND_ACCEPTED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
BE11_NEGATIVE
echo '=== BE11 / EIGHT CONCURRENT RECOVERY REVIEW ATTEMPTS ==='
export CONTAINER DB
python3 - <<'BE11_RACE'
from concurrent.futures import ThreadPoolExecutor
import os,subprocess
cmd=['docker','exec','-i','-u','postgres',os.environ['CONTAINER'],'psql','-X','-A','-t','-w','-v','ON_ERROR_STOP=1','-U','postgres','-d',os.environ['DB']]
q="""BEGIN;
SET LOCAL ROLE be08_restricted_executor;
SELECT disposition FROM public."marketplaceBE11RecordRecoveryReview"('be08_tenant','be10_res_1','be10_op_2','be11_job_1','RETRY_REVIEW','be11_decision_1','be11_ref_1','RETRY_REVIEW_REQUESTED','test_operator','AWAITING_REVIEW');
COMMIT;"""
def run(_):
 p=subprocess.run(cmd,input=q,text=True,capture_output=True,timeout=30)
 if p.returncode:raise RuntimeError(p.stderr)
 a=[v.strip() for v in p.stdout.splitlines() if v.strip() in ('NEW','DUPLICATE')]
 if len(a)!=1:raise AssertionError(p.stdout)
 return a[0]
with ThreadPoolExecutor(max_workers=8) as pool: x=list(pool.map(run,range(8)))
assert x.count('NEW')==1 and x.count('DUPLICATE')==7,x
print('PASS: BE11 1 NEW + 7 DUPLICATE')
BE11_RACE
PSQL <<'BE11_INTEGRITY'
DO $$ BEGIN
 IF (SELECT count(*) FROM public."MarketplaceBE11RecoveryJob" WHERE "id"='be11_job_1')<>1
 OR (SELECT count(*) FROM public."MarketplaceBE11RecoveryDecision" WHERE "jobId"='be11_job_1')<>1
 THEN RAISE EXCEPTION 'BE11_DUPLICATE_HISTORY';END IF;
 IF EXISTS(SELECT 1 FROM public."MarketplaceSettlement" WHERE "status" IN ('APPROVED','PROCESSING','COMPLETED'))
 THEN RAISE EXCEPTION 'BE11_FINANCE_ACTIVATED';END IF;
 BEGIN
 UPDATE public."MarketplaceBE11RecoveryJob" SET "kind"='MANUAL_REVIEW' WHERE "id"='be11_job_1';
 RAISE EXCEPTION 'BE11_MUTATION_ALLOWED';
 EXCEPTION WHEN check_violation THEN NULL;END;
 BEGIN
 DELETE FROM public."MarketplaceBE11RecoveryDecision" WHERE "id"='be11_decision_1';
 RAISE EXCEPTION 'BE11_DELETE_ALLOWED';
 EXCEPTION WHEN check_violation THEN NULL;END;
END $$;
BE11_INTEGRITY
if PSQL > "$WORK/be11-conflict.txt" 2>&1 <<'BE11_CONFLICT'
BEGIN; SET LOCAL ROLE be08_restricted_executor;
SELECT * FROM public."marketplaceBE11RecordRecoveryReview"('be08_tenant','be10_res_1','be10_op_2','be11_job_1','RETRY_REVIEW','be11_decision_conflict','be11_ref_1','MANUAL_ESCALATION','test_operator','CONFLICT_REASON');
COMMIT;
BE11_CONFLICT
then echo 'FAIL: BE11 idempotency conflict accepted'; exit 1;fi
grep -q BE11_DECISION_CONFLICT "$WORK/be11-conflict.txt"
if PSQL > "$WORK/be11-tenant.txt" 2>&1 <<'BE11_TENANT'
BEGIN; SET LOCAL ROLE be08_restricted_executor;
SELECT * FROM public."marketplaceBE11RecordRecoveryReview"('foreign_tenant','be10_res_1','be10_op_2','be11_tenant_job','RETRY_REVIEW','be11_tenant_dec','be11_tenant_ref','ACKNOWLEDGED','test_operator','TENANT_REJECTED');
COMMIT;
BE11_TENANT
then echo 'FAIL: BE11 cross tenant accepted';exit 1;fi
grep -q BE11_RESERVATION_DENIED "$WORK/be11-tenant.txt"
echo 'PASS: BE11 PostgreSQL recovery review acceptance; NO FINANCIAL RETRY EXECUTION'

echo '=== BE11 OPERATIONAL REPORT + REVIEW LEASE ACCEPTANCE ==='
PSQL < "$D/marketplaceBE11OperationalIntegration.sql"
PSQL <<'BE11_OP_SETUP'
DO $$ BEGIN
 IF has_function_privilege('be08_restricted_executor','public."marketplaceBE11ClaimReview"(text,text,text,text,text)','EXECUTE')
 OR has_function_privilege('be08_untrusted','public."marketplaceBE11ReadOperationalCounts"(text)','EXECUTE')
 OR has_table_privilege('be08_untrusted','public."MarketplaceBE11ReviewClaim"','INSERT')
 THEN RAISE EXCEPTION 'BE11_REPORT_OR_CLAIM_PUBLIC_ACCESS'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid='public."MarketplaceBE11ReviewClaim"'::regclass AND relrowsecurity AND relforcerowsecurity)
 THEN RAISE EXCEPTION 'BE11_CLAIM_RLS_MISSING'; END IF;
END $$;
GRANT EXECUTE ON FUNCTION public."marketplaceBE11ClaimReview"(text,text,text,text,text),public."marketplaceBE11ReadOperationalCounts"(text) TO be08_restricted_executor;
BE11_OP_SETUP
PSQL <<'BE11_OP_REPORT'
DO $$ DECLARE v record; BEGIN
 SELECT * INTO v FROM public."marketplaceBE11ReadOperationalCounts"('be08_tenant');
 IF v.reservations<>1 OR v.deferred_retries<>1 OR v.review_jobs<>1 OR v.claimed_reviews<>0 THEN
 RAISE EXCEPTION 'BE11_REPORT_COUNTS_INCORRECT'; END IF;
 SELECT * INTO v FROM public."marketplaceBE11ReadOperationalCounts"('be08_foreign');
 IF v.reservations<>0 OR v.review_jobs<>0 OR v.claimed_reviews<>0 THEN
 RAISE EXCEPTION 'BE11_CROSS_TENANT_REPORT_LEAK'; END IF;
END $$;
BE11_OP_REPORT
export CONTAINER DB
python3 - <<'BE11_OP_RACE'
from concurrent.futures import ThreadPoolExecutor
import subprocess,os
c=os.environ['CONTAINER'];db=os.environ['DB']
q='''BEGIN;
SET LOCAL ROLE be08_restricted_executor;
SELECT disposition FROM public."marketplaceBE11ClaimReview"('be08_tenant','be11_job_1','be11_claim_1','be11_claim_ref_1','operator_test');
COMMIT;'''
def f(_):
 p=subprocess.run(['docker','exec','-i','-u','postgres',c,'psql','-X','-A','-t','-w','-v','ON_ERROR_STOP=1','-U','postgres','-d',db],input=q,text=True,capture_output=True,timeout=25)
 if p.returncode:raise RuntimeError(p.stderr)
 a=[x.strip() for x in p.stdout.splitlines() if x.strip() in ('NEW','DUPLICATE')]
 if len(a)!=1:raise AssertionError(p.stdout)
 return a[0]
with ThreadPoolExecutor(max_workers=8) as pool:r=list(pool.map(f,range(8)))
assert r.count('NEW')==1 and r.count('DUPLICATE')==7,r
print('PASS: BE11 review lease 1 NEW + 7 DUPLICATE')
BE11_OP_RACE
PSQL <<'BE11_OP_INTEGRITY'
DO $$ DECLARE v record; BEGIN
 SELECT * INTO v FROM public."marketplaceBE11ReadOperationalCounts"('be08_tenant');
 IF v.claimed_reviews<>1 THEN RAISE EXCEPTION 'BE11_CLAIM_REPORT_MISMATCH'; END IF;
 BEGIN
 UPDATE public."MarketplaceBE11ReviewClaim" SET "attempt"=2 WHERE "id"='be11_claim_1';
 RAISE EXCEPTION 'BE11_CLAIM_MUTABLE';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
 DELETE FROM public."MarketplaceBE11ReviewClaim" WHERE "id"='be11_claim_1';
 RAISE EXCEPTION 'BE11_CLAIM_DELETABLE';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 IF EXISTS(SELECT 1 FROM public."MarketplaceSettlement" WHERE "status" IN ('APPROVED','PROCESSING','COMPLETED'))
 THEN RAISE EXCEPTION 'BE11_FINANCIAL_ACTIVATION'; END IF;
END $$;
BE11_OP_INTEGRITY
if PSQL > "$WORK/be11-active-lease.txt" 2>&1 <<'BE11_ACTIVE_LEASE'
BEGIN; SET LOCAL ROLE be08_restricted_executor;
SELECT * FROM public."marketplaceBE11ClaimReview"('be08_tenant','be11_job_1','be11_claim_2','be11_claim_ref_2','operator_test');
COMMIT;
BE11_ACTIVE_LEASE
then echo 'FAIL: Active concurrent lease accepted';exit 1;fi
grep -q BE11_CLAIM_ACTIVE_LEASE "$WORK/be11-active-lease.txt"
if PSQL > "$WORK/be11-foreign-claim.txt" 2>&1 <<'BE11_FOREIGN_CLAIM'
BEGIN; SET LOCAL ROLE be08_restricted_executor;
SELECT * FROM public."marketplaceBE11ClaimReview"('be08_foreign','be11_job_1','be11_claim_foreign','be11_claim_foreign_ref','operator_test');
COMMIT;
BE11_FOREIGN_CLAIM
then echo 'FAIL: Foreign tenant claim accepted';exit 1;fi
grep -q BE11_CLAIM_JOB_DENIED "$WORK/be11-foreign-claim.txt"
echo 'PASS: BE11 DB counts, tenant isolation, claim serialization, active-lease denial, immutability'


echo "=== BE11 / REAL DATABASE AUDIT AUTHORIZATION ==="

PSQL < "$D/marketplaceBE11PersistentOperations.sql"

PSQL <<'BE11_AUTH_GRANT'
-- Disposable test database only.
GRANT EXECUTE ON FUNCTION
  public."marketplaceBE11AppendOperationalEvidence"(
    text,text,text,text,text,text,text,text,text,text
  )
TO be08_restricted_executor;
BE11_AUTH_GRANT

# The restricted executor knows the tenant and actor references,
# but must not be able to manufacture an authorized session.
if PSQL > "$WORK/be11-forged-actor.txt" 2>&1 <<'BE11_FORGED'
BEGIN;
SET LOCAL ROLE be08_restricted_executor;
SELECT public."marketplaceBE11AppendOperationalEvidence"(
  'be11_forged_audit',
  'be08_tenant',
  'forged_owner',
  'forged_session',
  'forged_token',
  'report',
  'BE11_REPORT_READ',
  NULL,
  NULL,
  NULL
);
COMMIT;
BE11_FORGED
then
  echo "FAIL: Forged reporting actor accepted"
  exit 1
fi

grep -q BE11_EVIDENCE_ACTOR_DENIED \
  "$WORK/be11-forged-actor.txt"

PSQL <<'BE11_AUTH_VERIFY'
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public."MarketplaceBE11OperationalAudit"
    WHERE "id"='be11_forged_audit'
  ) THEN
    RAISE EXCEPTION 'BE11_FORGED_AUDIT_PERSISTED';
  END IF;

  IF has_table_privilege(
    'be08_restricted_executor',
    'public."User"',
    'SELECT'
  )
  OR has_table_privilege(
    'be08_restricted_executor',
    'public."UserSession"',
    'SELECT'
  )
  OR has_table_privilege(
    'be08_restricted_executor',
    'public."MarketplaceBE11OperationalAudit"',
    'INSERT'
  ) THEN
    RAISE EXCEPTION 'BE11_AUDIT_PRIVILEGE_EXCESS';
  END IF;

  RAISE NOTICE
    'PASS: Forged actor/session rejected without persistence';
  RAISE NOTICE
    'PASS: Restricted executor has no direct identity or audit access';
END
$$;
BE11_AUTH_VERIFY

echo "PASS: BE11 database audit authorization boundary"



echo "=== BE11_REAL_OWNER_ACCEPTANCE ==="

echo "=== PREPARE DISPOSABLE ACTIVE TENANT ==="

PSQL <<'TENANT_SETUP'
UPDATE public."Tenant"
SET status='ACTIVE'
WHERE id='be08_tenant';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public."Tenant"
    WHERE id='be08_tenant'
      AND status::text='ACTIVE'
  ) THEN
    RAISE EXCEPTION 'BE11_TEST_TENANT_NOT_ACTIVE';
  END IF;
END $$;
TENANT_SETUP

python3 - "$CONTAINER" "$DB" "$WORK" <<'FIXTURE'
import subprocess
import sys
from pathlib import Path

container, db, work = sys.argv[1:]

def query(sql):
    result = subprocess.run(
        [
            "docker", "exec", "-u", "postgres", container,
            "psql", "-XAt", "-F", "|",
            "-v", "ON_ERROR_STOP=1",
            "-U", "postgres", "-d", db,
            "-c", sql
        ],
        capture_output=True,
        text=True,
        timeout=20
    )
    if result.returncode:
        raise RuntimeError(result.stderr)
    return [
        row.split("|")
        for row in result.stdout.splitlines()
        if row.strip()
    ]

def identifier(value):
    return '"' + value.replace('"', '""') + '"'

def literal(value):
    return "'" + value.replace("'", "''") + "'"

def prepare(table, values):
    columns = query(f"""
        SELECT
          a.attname,
          pg_catalog.format_type(a.atttypid,a.atttypmod),
          a.attnotnull::text,
          (ad.adbin IS NOT NULL)::text
        FROM pg_attribute a
        JOIN pg_class c ON c.oid=a.attrelid
        JOIN pg_namespace n ON n.oid=c.relnamespace
        LEFT JOIN pg_attrdef ad
          ON ad.adrelid=c.oid AND ad.adnum=a.attnum
        WHERE n.nspname='public'
          AND c.relname={literal(table)}
          AND a.attnum>0
          AND NOT a.attisdropped
        ORDER BY a.attnum
    """)

    if not columns:
        raise RuntimeError(f"Missing table: {table}")

    entries = []

    for name, kind, required, default in columns:
        if name in values:
            entries.append((name, values[name]))
            continue

        if required != "true" or default == "true":
            continue

        key = name.lower()

        if "email" in key:
            value = "'be11-owner@example.invalid'"
        elif "password" in key or "hash" in key:
            value = "'be11_test_only_hash'"
        elif key in ("name", "firstname", "lastname"):
            value = "'BE11 Test Owner'"
        elif "phone" in key:
            value = "'+250700000001'"
        elif "timestamp" in kind or kind == "date":
            value = "transaction_timestamp()"
        elif kind == "boolean":
            value = "false"
        elif kind in (
            "integer", "bigint", "smallint",
            "numeric", "double precision", "real"
        ):
            value = "0"
        elif kind in ("text", "character varying"):
            value = literal("be11_fixture_" + key)
        elif kind == "uuid":
            value = "'00000000-0000-4000-8000-000000000011'"
        else:
            raise RuntimeError(
                f"STOP: Explicit fixture needed: {table}.{name} ({kind})"
            )

        entries.append((name, value))

    names = ", ".join(identifier(name) for name, _ in entries)
    data = ", ".join(value for _, value in entries)

    return (
        f'INSERT INTO public.{identifier(table)} '
        f'({names}) VALUES ({data});'
    )

owner = prepare("User", {
    "id": "'be11_real_owner'",
    "tenantId": "'be08_tenant'",
    "role": "'OWNER'",
    "is_active": "true",
})

session = prepare("UserSession", {
    "id": "'be11_real_session'",
    "tenantId": "'be08_tenant'",
    "userId": "'be11_real_owner'",
    "tokenId": "'be11_real_token'",
    "isRevoked": "false",
    "expiresAt": "transaction_timestamp() + interval '1 hour'",
})

Path(work, "be11-owner.sql").write_text(
    owner + "\n" + session + "\n"
)

print("PASS: Real-schema Owner fixture generated")
FIXTURE

PSQL < "$WORK/be11-owner.sql"

echo "=== AUTHORIZED OWNER AUDIT WRITE ==="

PSQL <<'OWNER_WRITE'
BEGIN;
SET LOCAL ROLE be08_restricted_executor;

SELECT public."marketplaceBE11AppendOperationalEvidence"(
  'be11_real_audit',
  'be08_tenant',
  'be11_real_owner',
  'be11_real_session',
  'be11_real_token',
  'report',
  'BE11_REPORT_READ',
  'be11_real_alert',
  'BE11_RECONCILIATION_MISMATCH',
  'critical'
);

COMMIT;
OWNER_WRITE

echo "=== VERIFY PERSISTENT AUDIT AND ALERT ==="

PSQL <<'OWNER_VERIFY'
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public."MarketplaceBE11OperationalAudit"
    WHERE "id"='be11_real_audit'
      AND "tenantId"='be08_tenant'
      AND "actorReference"='be11_real_owner'
      AND "eventCode"='BE11_REPORT_READ'
  ) OR NOT EXISTS (
    SELECT 1
    FROM public."MarketplaceBE11OperationalAlert"
    WHERE "id"='be11_real_alert'
      AND "tenantId"='be08_tenant'
      AND "alertCode"='BE11_RECONCILIATION_MISMATCH'
      AND "severity"='critical'
  ) THEN
    RAISE EXCEPTION 'BE11_OWNER_PERSISTENCE_FAILED';
  END IF;

  RAISE NOTICE 'PASS: Authorized Owner audit and alert persisted';
END $$;
OWNER_VERIFY

echo "=== REVOKED SESSION MUST FAIL ==="

PSQL <<'REVOKE_SESSION'
UPDATE public."UserSession"
SET "isRevoked"=true
WHERE id='be11_real_session';
REVOKE_SESSION

if PSQL > "$WORK/be11-revoked.txt" 2>&1 <<'REVOKED_WRITE'
BEGIN;
SET LOCAL ROLE be08_restricted_executor;

SELECT public."marketplaceBE11AppendOperationalEvidence"(
  'be11_revoked_audit',
  'be08_tenant',
  'be11_real_owner',
  'be11_real_session',
  'be11_real_token',
  'report',
  'BE11_REPORT_READ',
  NULL,
  NULL,
  NULL
);

COMMIT;
REVOKED_WRITE
then
  echo "FAIL: Revoked session accepted"
  exit 1
fi

grep -q BE11_EVIDENCE_ACTOR_DENIED \
  "$WORK/be11-revoked.txt"

echo "=== RECOVERY PERMISSION VERIFICATION ==="

PSQL <<'SECURITY_VERIFY'
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public."MarketplaceBE11OperationalAudit"
    WHERE "id"='be11_revoked_audit'
  ) THEN
    RAISE EXCEPTION 'BE11_REVOKED_AUDIT_PERSISTED';
  END IF;

  IF has_table_privilege(
    'be08_restricted_executor',
    'public."MarketplaceBE11RecoveryJob"',
    'INSERT'
  ) OR has_table_privilege(
    'be08_restricted_executor',
    'public."MarketplaceBE11ReviewClaim"',
    'INSERT'
  ) OR has_table_privilege(
    'be08_restricted_executor',
    'public."MarketplaceBE11OperationalAudit"',
    'INSERT'
  ) THEN
    RAISE EXCEPTION 'BE11_DIRECT_TABLE_WRITE_ALLOWED';
  END IF;

  RAISE NOTICE 'PASS: Revoked session rejected';
  RAISE NOTICE 'PASS: No unauthorized direct table writes';
END $$;
SECURITY_VERIFY

echo "PASS: BE11_REAL_OWNER_ACCEPTANCE"


echo "=== BE11_RESTRICTED_RECOVERY_ACCEPTANCE ==="

# This disposable database already contains a real Owner fixture.
# Its session was revoked by the preceding audit test.
PSQL <<'BE11_RECOVERY_SESSION'
UPDATE public."UserSession"
SET "isRevoked"=false
WHERE id='be11_real_session';

-- Use the existing non-login untrusted test role.
-- It receives EXECUTE on only the new authorized wrappers.
GRANT EXECUTE ON FUNCTION
  public."marketplaceBE11AuthorizedRecordReview"(
    text,text,text,text,text,text,text,text,text,text,text,text
  )
TO be08_untrusted;

GRANT EXECUTE ON FUNCTION
  public."marketplaceBE11AuthorizedClaimReview"(
    text,text,text,text,text,text,text
  )
TO be08_untrusted;
BE11_RECOVERY_SESSION

PSQL <<'BE11_RECOVERY_ROLE'
DO $$
BEGIN
  IF has_function_privilege(
    'be08_untrusted',
    'public."marketplaceBE11RecordRecoveryReview"(text,text,text,text,text,text,text,text,text,text)',
    'EXECUTE'
  )
  OR has_function_privilege(
    'be08_untrusted',
    'public."marketplaceBE11ClaimReview"(text,text,text,text,text)',
    'EXECUTE'
  )
  OR has_table_privilege(
    'be08_untrusted',
    'public."MarketplaceBE11RecoveryJob"',
    'INSERT'
  )
  OR has_table_privilege(
    'be08_untrusted',
    'public."MarketplaceBE11ReviewClaim"',
    'INSERT'
  )
  THEN
    RAISE EXCEPTION 'BE11_RECOVERY_EXCESSIVE_PRIVILEGE';
  END IF;

  RAISE NOTICE 'PASS: Only authorized wrappers executable';
END $$;
BE11_RECOVERY_ROLE

echo "=== AUTHORIZED REVIEW AND CLAIM ==="

PSQL <<'BE11_RECOVERY_WRITE'
BEGIN;
SET LOCAL ROLE be08_untrusted;

SELECT disposition
FROM public."marketplaceBE11AuthorizedRecordReview"(
  'be08_tenant',
  'be10_res_1',
  'be10_op_1',
  'be11_wrapped_job',
  'MANUAL_REVIEW',
  'be11_wrapped_decision',
  'be11_wrapped_reference',
  'ACKNOWLEDGED',
  'be11_real_owner',
  'REVIEW_ACKNOWLEDGED',
  'be11_real_session',
  'be11_real_token'
);

SELECT disposition
FROM public."marketplaceBE11AuthorizedRecordReview"(
  'be08_tenant',
  'be10_res_1',
  'be10_op_1',
  'be11_wrapped_job',
  'MANUAL_REVIEW',
  'be11_wrapped_decision',
  'be11_wrapped_reference',
  'ACKNOWLEDGED',
  'be11_real_owner',
  'REVIEW_ACKNOWLEDGED',
  'be11_real_session',
  'be11_real_token'
);

SELECT disposition,attempt
FROM public."marketplaceBE11AuthorizedClaimReview"(
  'be08_tenant',
  'be11_wrapped_job',
  'be11_wrapped_claim',
  'be11_wrapped_claim_reference',
  'be11_real_owner',
  'be11_real_session',
  'be11_real_token'
);

COMMIT;
BE11_RECOVERY_WRITE

PSQL <<'BE11_RECOVERY_VERIFY'
DO $$
BEGIN
  IF (
    SELECT count(*)
    FROM public."MarketplaceBE11RecoveryDecision"
    WHERE "id"='be11_wrapped_decision'
  ) <> 1
  OR (
    SELECT count(*)
    FROM public."MarketplaceBE11ReviewClaim"
    WHERE "id"='be11_wrapped_claim'
  ) <> 1
  THEN
    RAISE EXCEPTION 'BE11_RECOVERY_PERSISTENCE_FAILED';
  END IF;

  RAISE NOTICE 'PASS: Authorized review and claim persisted';
END $$;
BE11_RECOVERY_VERIFY

echo "=== REVOKED SESSION AND CROSS-TENANT DENIAL ==="

PSQL <<'BE11_RECOVERY_REVOKE'
UPDATE public."UserSession"
SET "isRevoked"=true
WHERE id='be11_real_session';
BE11_RECOVERY_REVOKE

if PSQL > "$WORK/be11-recovery-revoked.txt" 2>&1 <<'BE11_RECOVERY_DENY'
BEGIN;
SET LOCAL ROLE be08_untrusted;

SELECT *
FROM public."marketplaceBE11AuthorizedClaimReview"(
  'be08_tenant',
  'be11_wrapped_job',
  'be11_revoked_claim',
  'be11_revoked_claim_reference',
  'be11_real_owner',
  'be11_real_session',
  'be11_real_token'
);

COMMIT;
BE11_RECOVERY_DENY
then
  echo "FAIL: Revoked recovery claim accepted"
  exit 1
fi

grep -q BE11_RECOVERY_AUTHORIZATION_DENIED \
  "$WORK/be11-recovery-revoked.txt"

if PSQL > "$WORK/be11-recovery-foreign.txt" 2>&1 <<'BE11_RECOVERY_FOREIGN'
BEGIN;
SET LOCAL ROLE be08_untrusted;

SELECT *
FROM public."marketplaceBE11AuthorizedClaimReview"(
  'foreign_tenant',
  'be11_wrapped_job',
  'be11_foreign_claim',
  'be11_foreign_claim_reference',
  'be11_real_owner',
  'be11_real_session',
  'be11_real_token'
);

COMMIT;
BE11_RECOVERY_FOREIGN
then
  echo "FAIL: Cross-tenant recovery claim accepted"
  exit 1
fi

grep -q BE11_RECOVERY_AUTHORIZATION_DENIED \
  "$WORK/be11-recovery-foreign.txt"

PSQL <<'BE11_RECOVERY_FINAL'
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public."MarketplaceBE11ReviewClaim"
    WHERE "id" IN ('be11_revoked_claim','be11_foreign_claim')
  ) THEN
    RAISE EXCEPTION 'BE11_UNAUTHORIZED_RECOVERY_PERSISTED';
  END IF;

  RAISE NOTICE
    'PASS: Revoked and cross-tenant claims denied';
END $$;
BE11_RECOVERY_FINAL

echo "PASS: BE11_RESTRICTED_RECOVERY_ACCEPTANCE"

echo '=== BE09 TEST-SCOPE PERMISSIONS ONLY ==='
PSQL <<'SQL'
DO $$ BEGIN
 IF has_function_privilege('be08_restricted_executor','public."marketplaceBE09CaptureProviderOutcome"(text,text,text,text,text,text,bigint,text,timestamptz)','EXECUTE')
 OR has_function_privilege('be08_untrusted','public."marketplaceBE09PostVerifiedChargebackLoss"(text,text)','EXECUTE')
 THEN RAISE EXCEPTION 'BE09_UNTRUSTED_ROLE_CAN_EXECUTE'; END IF;
END $$;
-- Synthetic only. A production worker grant MUST require separate review.
GRANT EXECUTE ON FUNCTION public."marketplaceBE09PostVerifiedChargebackLoss"(text,text) TO be08_restricted_executor;
SQL
PSQL <<'SQL'
BEGIN;
SET LOCAL ROLE be08_restricted_executor;
SELECT disposition FROM public."marketplaceBE09RecordProtectedCaseReview"('be08_tenant','be08_verified','be09_cb_case','be09_cb_case_ref','CHARGEBACK',2000);
COMMIT;
BEGIN;
SET LOCAL ROLE be09_trusted_evidence_worker;
SELECT disposition FROM public."marketplaceBE09CaptureProviderOutcome"(
 'be09_cb_evidence','be08_tenant','be08_verified','987654321','CHARGEBACK','lost',2000,
 repeat('a',64),transaction_timestamp());
COMMIT;
SQL
echo '=== BE09 MID-POSTING ATOMIC ROLLBACK ==='
python3 - "$D/marketplaceBE09ProtectedChargeback.sql" "$WORK/chargeback-inject.sql" "$WORK/chargeback-restore.sql" <<'PYTHON_INJECT'
from pathlib import Path
import sys
s=Path(sys.argv[1]).read_text()
a='CREATE FUNCTION public."marketplaceBE09PostVerifiedChargebackLoss"('
b='ALTER FUNCTION public."marketplaceBE09PostVerifiedChargebackLoss"'
assert s.count(a)==1 and s.count(b)==1
body=s[s.index(a):s.index(b)].replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION',1)
marker=' IF e."amount"-fee_part>0 THEN'
assert body.count(marker)==1
Path(sys.argv[2]).write_text(body.replace(marker," RAISE EXCEPTION 'BE09_CHARGEBACK_INJECTED_ABORT';\n"+marker,1))
Path(sys.argv[3]).write_text(body)
PYTHON_INJECT
PSQL < "$WORK/chargeback-inject.sql"
if PSQL > "$WORK/fault.txt" 2>&1 <<'SQL_FAULT'
BEGIN;SET LOCAL ROLE be08_restricted_executor;
SELECT * FROM public."marketplaceBE09PostVerifiedChargebackLoss"('be08_tenant','be09_cb_evidence');
COMMIT;
SQL_FAULT
then echo 'FAIL: fault injection did not abort'; exit 1; fi
grep -q BE09_CHARGEBACK_INJECTED_ABORT "$WORK/fault.txt"
PSQL <<'SQL_ROLLBACK'
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public."MarketplaceLedgerEvent" WHERE "id"='be09_cb_be09_cb_evidence')
 OR EXISTS(SELECT 1 FROM public."MarketplaceLedgerEntry" WHERE "eventId"='be09_cb_be09_cb_evidence')
 THEN RAISE EXCEPTION 'BE09_CHARGEBACK_PARTIAL_COMMIT'; END IF;
 RAISE NOTICE 'PASS: Fault-injected chargeback posting rolled back entirely';
END $$;
SQL_ROLLBACK
PSQL < "$WORK/chargeback-restore.sql"
echo '=== BE09 EIGHT CONCURRENT CHARGEBACK POSTINGS ==='
export CONTAINER DB
python3 - <<'PY'
from concurrent.futures import ThreadPoolExecutor
import subprocess,os
c=os.environ['CONTAINER'];db=os.environ['DB']
q='BEGIN; SET LOCAL ROLE be08_restricted_executor; SELECT disposition FROM public."marketplaceBE09PostVerifiedChargebackLoss"(\'be08_tenant\',\'be09_cb_evidence\'); COMMIT;'
def f(_):
 p=subprocess.run(['docker','exec','-i','-u','postgres',c,'psql','-X','-A','-t','-w','-v','ON_ERROR_STOP=1','-U','postgres','-d',db],input=q,text=True,capture_output=True)
 if p.returncode: raise RuntimeError(p.stderr)
 a=[x.strip() for x in p.stdout.splitlines() if x.strip() in ('NEW','DUPLICATE')]
 if len(a)!=1:raise AssertionError(p.stdout)
 return a[0]
with ThreadPoolExecutor(max_workers=8) as pool:r=list(pool.map(f,range(8)))
assert r.count('NEW')==1 and r.count('DUPLICATE')==7,r
print('PASS: 1 NEW + 7 DUPLICATE')
PY
PSQL <<'SQL'
DO $$ DECLARE d numeric;c numeric;f numeric;s numeric; BEGIN
 SELECT coalesce(sum("amount") FILTER(WHERE "side"='DEBIT'),0),coalesce(sum("amount") FILTER(WHERE "side"='CREDIT'),0),
 coalesce(sum("amount") FILTER(WHERE "accountCode"='PLATFORM_COMMISSION_PENDING'),0),
 coalesce(sum("amount") FILTER(WHERE "accountCode"='SELLER_PAYABLE_PENDING'),0)
 INTO d,c,f,s FROM public."MarketplaceLedgerEntry" WHERE "eventId"='be09_cb_be09_cb_evidence';
 IF d<>2000 OR c<>2000 OR f<>100 OR s<>1900 THEN RAISE EXCEPTION 'BE09_CHARGEBACK_ACCOUNTING_FAILED: %, %, %, %',d,c,f,s; END IF;
 IF (SELECT count(*) FROM public."MarketplaceLedgerEvent" WHERE "verifiedTransactionId"='be08_verified' AND "status"='POSTED')<>1
 THEN RAISE EXCEPTION 'BE09_ORIGINAL_MUTATED'; END IF;
 RAISE NOTICE 'PASS: Chargeback debit/credit=2000 seller=1900 commission=100, original immutable';
END $$;
SQL
if PSQL > "$WORK/cross-tenant.txt" 2>&1 <<'SQL'
BEGIN; SET LOCAL ROLE be08_restricted_executor;
SELECT * FROM public."marketplaceBE09PostVerifiedChargebackLoss"('be08_foreign','be09_cb_evidence');
COMMIT;
SQL
then echo 'FAIL: Foreign tenant posted'; exit 1; fi
grep -q BE09_VERIFIED_CHARGEBACK_LOSS_REQUIRED "$WORK/cross-tenant.txt"
# No direct custody write for app executor.
PSQL <<'SQL'
DO $$ BEGIN
 IF has_table_privilege('be08_restricted_executor','public."MarketplaceBE09ProviderOutcomeEvidence"','INSERT')
 THEN RAISE EXCEPTION 'BE09_DIRECT_EVIDENCE_FORGERY_ALLOWED'; END IF;
 RAISE NOTICE 'PASS: cross-tenant rejection and direct custody denial';
END $$;
SQL
echo 'PASS: Integrated SQL acceptance (synthetic provider fixture only)'
