#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$HOME/Projects/storvex"
SOURCE=apps/api/test/marketplaceBE09Integrated.postgres.sh
[ -s "$SOURCE" ]
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
python3 - "$SOURCE" "$WORK/integrated.sh" <<'PY'
from pathlib import Path
import sys
s=Path(sys.argv[1]).read_text()
needle="echo 'PASS: Integrated SQL acceptance (synthetic provider fixture only)'"
assert s.count(needle)==1
# Integration retains its existing automatic disposable DB cleanup.
addition=r'''PSQL < "$D/marketplaceBE09ProtectedCloseout.sql"
PSQL <<'SQL_CLOSEOUT'
DO $$ BEGIN
 IF has_function_privilege('be08_restricted_executor','public."marketplaceBE09CancelUnpaidRequest"(text,text,text)','EXECUTE')
 OR has_function_privilege('be08_restricted_executor','public."marketplaceBE09ReconcileCapturedOutcome"(text,text)','EXECUTE')
 OR has_table_privilege('be08_restricted_executor','public."MarketplaceBE09CancellationAudit"','INSERT')
 OR has_table_privilege('be08_restricted_executor','public."MarketplaceBE09OutcomeReconciliation"','INSERT')
 THEN RAISE EXCEPTION 'BE09_CLOSEOUT_UNTRUSTED_AUTHORITY'; END IF;
 IF NOT (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid='public."MarketplaceBE09CancellationAudit"'::regclass)
 OR NOT (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid='public."MarketplaceBE09OutcomeReconciliation"'::regclass)
 THEN RAISE EXCEPTION 'BE09_CLOSEOUT_RLS_REQUIRED'; END IF;
END $$;
-- Test-scope grants only; do NOT grant these in production.
GRANT EXECUTE ON FUNCTION public."marketplaceBE09CancelUnpaidRequest"(text,text,text),
 public."marketplaceBE09ReconcileCapturedOutcome"(text,text) TO be08_restricted_executor;
BEGIN;
SET LOCAL ROLE be08_restricted_executor;
SELECT * FROM public."marketplaceBE09ReconcileCapturedOutcome"('be08_tenant','be09_cb_evidence');
COMMIT;
DO $$ BEGIN
 IF (SELECT "status" FROM public."MarketplaceBE09OutcomeReconciliation" WHERE "evidenceId"='be09_cb_evidence') <> 'MATCHED'
 THEN RAISE EXCEPTION 'BE09_CLOSEOUT_RECONCILE_NOT_MATCHED'; END IF;
END $$;
SQL_CLOSEOUT
# Clone a synthetic request without its financial intent; isolate fresh state by unique IDs.
PSQL <<'SQL_CANCEL'
INSERT INTO public."MarketplaceRequest"
SELECT (jsonb_populate_record(NULL::public."MarketplaceRequest",
 to_jsonb(r) || jsonb_build_object(
 'id','be09_unpaid_request','requestNumber','be09_unpaid_number',
 'trackingToken','be09_unpaid_track','clientRequestId','be09_unpaid_client',
 'status','REQUESTED','saleId',NULL,'cancelledAt',NULL,'completedAt',NULL,
 'confirmedAt',NULL,'rejectedAt',NULL))) .*
FROM public."MarketplaceRequest" r WHERE r."id"='be08_request';
DO $$ BEGIN
 IF (SELECT COUNT(*) FROM public."MarketplaceRequest" WHERE "id"='be09_unpaid_request')<>1
 THEN RAISE EXCEPTION 'BE09_UNPAID_FIXTURE_NOT_CREATED'; END IF;
END $$;
BEGIN; SET LOCAL ROLE be08_restricted_executor;
SELECT * FROM public."marketplaceBE09CancelUnpaidRequest"('be08_tenant','be09_unpaid_request','be09_cancel_ref');
COMMIT;
BEGIN; SET LOCAL ROLE be08_restricted_executor;
SELECT * FROM public."marketplaceBE09CancelUnpaidRequest"('be08_tenant','be09_unpaid_request','be09_cancel_ref');
COMMIT;
DO $$ BEGIN
 IF (SELECT "status"::text FROM public."MarketplaceRequest" WHERE "id"='be09_unpaid_request')<>'CANCELLED'
 OR (SELECT COUNT(*) FROM public."MarketplaceBE09CancellationAudit" WHERE "requestId"='be09_unpaid_request')<>1
 THEN RAISE EXCEPTION 'BE09_CANCELLATION_NOT_ATOMIC_OR_IDEMPOTENT'; END IF;
END $$;
SQL_CANCEL
# Deny cancellation on a transaction with verified money.
if PSQL > "$WORK/cancel_denial.txt" 2>&1 <<'SQL_DENY'
BEGIN; SET LOCAL ROLE be08_restricted_executor;
SELECT * FROM public."marketplaceBE09CancelUnpaidRequest"('be08_tenant','be08_request','be09_invalid_cancel');
COMMIT;
SQL_DENY
then echo 'FAIL: Protected cancellation unexpectedly accepted a paid request';exit 1; fi
# Deny forged tenant reconciliation.
if PSQL > "$WORK/foreign_reconcile.txt" 2>&1 <<'SQL_DENY'
BEGIN; SET LOCAL ROLE be08_restricted_executor;
SELECT * FROM public."marketplaceBE09ReconcileCapturedOutcome"('be08_foreign','be09_cb_evidence');
COMMIT;
SQL_DENY
then echo 'FAIL: Foreign reconciliation accepted';exit 1; fi
PSQL <<'SQL_CLOSEOUT'
BEGIN;SET LOCAL ROLE be08_restricted_executor;
SELECT * FROM public."marketplaceBE09ReconcileCapturedOutcome"('be08_tenant','be09_cb_evidence');
COMMIT;
DO $$ BEGIN
 IF (SELECT count(*) FROM public."MarketplaceBE09OutcomeReconciliation" WHERE "evidenceId"='be09_cb_evidence')<>1
 THEN RAISE EXCEPTION 'BE09_RECONCILIATION_DUPLICATE'; END IF;
END $$;
SQL_CLOSEOUT
echo 'PASS: BE09 closeout security, reconciliation, duplicate and tenant denial (synthetic only)'
'''
s=s.replace(needle,addition+'\n'+needle)
Path(sys.argv[2]).write_text(s)
PY
bash "$WORK/integrated.sh"
