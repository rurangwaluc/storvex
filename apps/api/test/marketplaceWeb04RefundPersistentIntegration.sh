#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$HOME/Projects/storvex"
echo '=== WEB-04 / ISOLATED POSTGRES REFUND AUTHORIZATION ==='
echo 'PRIVATE CLUSTER ONLY / NO SHARED ROLES / NO LIVE FINANCE'
test "$(git branch --show-current)" = 'fix/flutterwave-renewal-concurrency-2026-10-27'
SQL='apps/api/prisma/review-proposals/marketplace-web04-buyer-refund-read.sql'
test -s "$SQL"
ROOT="$HOME/.local/share/storvex/web03-integration-isolated"
DATA="$ROOT/data"; SOCK="$ROOT/socket"; BIN='/usr/lib/postgresql/15/bin'
DB='storvex_web03_integration'; APP='storvex_web03_app'; OWNER='storvex_web03_integration_owner'
PORT=55483
for f in "$BIN/pg_ctl" "$BIN/psql"; do test -x "$f"; done
test -d "$DATA" && test -d "$SOCK"
test "$(stat -c %u "$DATA")" = "$(id -u)"
test "$(stat -c %a "$ROOT")" = 700
test "$(stat -c %a "$SOCK")" = 700
grep -Fx "listen_addresses = ''" "$DATA/postgresql.conf" >/dev/null
grep -Fx "unix_socket_directories = '$SOCK'" "$DATA/postgresql.conf" >/dev/null
# This cluster must be stopped; never interfere with an already-running server.
test ! -f "$DATA/postmaster.pid" || { echo 'STOP: Isolated cluster already active'; exit 1; }
STARTED=0
cleanup(){ local rc=$?; trap - EXIT; if [ "$STARTED" -eq 1 ]; then "$BIN/pg_ctl" -D "$DATA" -m fast -w stop >/dev/null || rc=1; fi; exit "$rc"; }
trap cleanup EXIT
"$BIN/pg_ctl" -D "$DATA" -l "$ROOT/postgres.log" -o "-c listen_addresses=''" -w start >/dev/null
STARTED=1
PSQL=("$BIN/psql" -X -w -v ON_ERROR_STOP=1 -h "$SOCK" -p "$PORT" -U "$(id -un)" -d "$DB")
pg(){ "${PSQL[@]}" "$@"; }
test "$(pg -At -c 'SHOW listen_addresses')" = ''
test "$(pg -At -c 'SHOW port')" = "$PORT"
test "$(pg -At -c 'SELECT current_database()')" = "$DB"
# Verify existing WEB-03 integration role and forced RLS; do not grant BYPASSRLS or alter roles.
pg <<'SQL'
DO $g$
DECLARE o text := 'storvex_web03_integration_owner'; a text := 'storvex_web03_app'; t text;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=o AND NOT rolcanlogin AND NOT rolsuper
  AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolinherit AND rolbypassrls) THEN
  RAISE EXCEPTION 'STOP: unexpected function-owner privileges'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=a AND rolcanlogin AND NOT rolsuper
  AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolbypassrls) THEN
  RAISE EXCEPTION 'STOP: unexpected application role'; END IF;
 IF EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.roleid
  WHERE r.rolname=o) THEN RAISE EXCEPTION 'STOP: function owner can be assumed'; END IF;
 FOREACH t IN ARRAY ARRAY['MarketplacePaymentIntent','MarketplacePaymentAttempt',
   'MarketplaceVerifiedTransaction','MarketplaceRefund'] LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid=format('public.%I',t)::regclass
   AND relrowsecurity AND relforcerowsecurity) THEN RAISE EXCEPTION 'STOP: RLS disabled: %',t; END IF;
  IF has_table_privilege(a,format('public.%I',t),'SELECT') THEN
   RAISE EXCEPTION 'STOP: app has direct finance SELECT'; END IF;
  IF NOT has_table_privilege(o,format('public.%I',t),'SELECT') THEN
   RAISE EXCEPTION 'STOP: owner lacks necessary SELECT'; END IF;
 END LOOP;
 -- An earlier interrupted test may have installed this function.
 -- Its exact source is checked before reuse; never overwrite blindly.
END $g$;
SQL
# Install only in dedicated private integration database. No mutation of financial rows.
echo '=== INSTALL WEB-04 REVIEWED FUNCTION INSIDE ISOLATED CLUSTER ==='
# For a retry, reuse only an EXACTLY matching installed function body.
# An unexpected function body aborts before any installation or test mutation.
EXISTING_BODY_HEX="$(pg -At -c "SELECT encode(convert_to(prosrc,'UTF8'),'hex') FROM pg_proc WHERE oid=to_regprocedure('public.\"marketplaceBuyerRefundProgressByTrackingToken\"(text)')")"
python3 - "$SQL" "$EXISTING_BODY_HEX" <<'BODYCHECK'
from pathlib import Path
import re,sys
source=Path(sys.argv[1]).read_text()
body=re.search(r'AS \$web04\$(.*?)\$web04\$;', source, re.S)
if body is None:
 raise SystemExit('STOP: Reviewed function source format unexpected')
installed=sys.argv[2]
if installed:
 if bytes.fromhex(installed).decode()!=body.group(1):
  raise SystemExit('STOP: Existing refund function differs from reviewed SQL; no overwrite')
 print('PASS: Existing refund function body matches reviewed source; safe to reuse')
else:
 print('PASS: Refund function not installed; guarded local install allowed')
BODYCHECK
if [ -z "$EXISTING_BODY_HEX" ]; then
 {
  printf 'BEGIN;\n'; cat "$SQL"
  printf '\nALTER FUNCTION public."marketplaceBuyerRefundProgressByTrackingToken"(text) OWNER TO "%s";\n' "$OWNER"
  printf 'REVOKE ALL ON FUNCTION public."marketplaceBuyerRefundProgressByTrackingToken"(text) FROM PUBLIC;\n'
  printf 'GRANT EXECUTE ON FUNCTION public."marketplaceBuyerRefundProgressByTrackingToken"(text) TO "%s";\n' "$APP"
  printf 'COMMIT;\n'
 } | pg -q
fi
# Positive and negative evidence tested as ordinary application role. Financial fixtures stay unchanged.
echo '=== CHECK REFUND READ PERMISSIONS, TENANT SEPARATION, FAIL-CLOSED ==='
pg -v app="$APP" -v owner="$OWNER" <<'SQL'
DO $test$
DECLARE p oid;
BEGIN
 SELECT to_regprocedure('public."marketplaceBuyerRefundProgressByTrackingToken"(text)') INTO p;
 IF p IS NULL THEN RAISE EXCEPTION 'STOP: refund function missing'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_proc f JOIN pg_roles r ON r.oid=f.proowner
  WHERE f.oid=p AND r.rolname='storvex_web03_integration_owner' AND f.prosecdef
    AND 'search_path=pg_catalog, pg_temp'=ANY(f.proconfig)) THEN
   RAISE EXCEPTION 'STOP: wrong function owner, security or search path'; END IF;
 IF NOT has_function_privilege('storvex_web03_app',p,'EXECUTE') THEN
   RAISE EXCEPTION 'STOP: app cannot execute'; END IF;
 IF EXISTS(SELECT 1 FROM pg_proc f, LATERAL aclexplode(COALESCE(f.proacl,acldefault('f',f.proowner))) a
   WHERE f.oid=p AND a.grantee=0 AND a.privilege_type='EXECUTE') THEN
   RAISE EXCEPTION 'STOP: PUBLIC can execute'; END IF;
END $test$;
SQL
# psql -U restricted role is guaranteed to be distinct from the cluster superuser.
APPPSQL=("$BIN/psql" -X -w -At -v ON_ERROR_STOP=1 -h "$SOCK" -p "$PORT" -U "$APP" -d "$DB")
assert_result(){ local token="$1" want="$2" actual; actual="$("${APPPSQL[@]}" -c "SELECT public.\"marketplaceBuyerRefundProgressByTrackingToken\"('$token')")"; test "$actual" = "$want" || { echo "STOP: refund status mismatch expected $want got $actual"; return 1; }; }
T2="$(printf '02%.0s' {1..32})"
T5="$(printf '05%.0s' {1..32})"
assert_result "$T2" 'NONE_RECORDED'
assert_result "$T5" 'NONE_RECORDED'
assert_result "$(printf '99%.0s' {1..32})" 'UNAVAILABLE'
if "${APPPSQL[@]}" -c 'SELECT count(*) FROM public."MarketplaceRefund"' >/dev/null 2>&1; then
 echo 'STOP: app can read private refund records'; exit 1
fi
# Test status transitions without leaving any refund/financial record behind.
pg <<'SQL'
BEGIN;
INSERT INTO public."MarketplaceRefund"
 ("id","tenantId","transactionId","refundReference","amount","currency","status")
 VALUES ('web04-refund-local-test','web03-tenant-a','web03-tx-2','web04-local-test',15000,'RWF','REQUESTED');
SET LOCAL ROLE "storvex_web03_app";
DO $verify$ BEGIN
 IF public."marketplaceBuyerRefundProgressByTrackingToken"(repeat('02',32)) <> 'REQUESTED'
  THEN RAISE EXCEPTION 'STOP: REQUESTED mismatch'; END IF;
 IF public."marketplaceBuyerRefundProgressByTrackingToken"(repeat('05',32)) <> 'NONE_RECORDED'
  THEN RAISE EXCEPTION 'STOP: tenant-B leak'; END IF;
END $verify$;
RESET ROLE;
UPDATE public."MarketplaceRefund" SET status='PROCESSING' WHERE id='web04-refund-local-test';
SET LOCAL ROLE "storvex_web03_app";
DO $verify$ BEGIN
 IF public."marketplaceBuyerRefundProgressByTrackingToken"(repeat('02',32)) <> 'PROCESSING'
  THEN RAISE EXCEPTION 'STOP: PROCESSING mismatch'; END IF;
END $verify$;
RESET ROLE;
UPDATE public."MarketplaceRefund" SET status='SUCCEEDED' WHERE id='web04-refund-local-test';
SET LOCAL ROLE "storvex_web03_app";
DO $verify$ BEGIN
 IF public."marketplaceBuyerRefundProgressByTrackingToken"(repeat('02',32)) <> 'UNAVAILABLE'
  THEN RAISE EXCEPTION 'STOP: unverified completedAt unexpectedly succeeds'; END IF;
END $verify$;
RESET ROLE;
UPDATE public."MarketplaceRefund" SET "completedAt"=CURRENT_TIMESTAMP WHERE id='web04-refund-local-test';
SET LOCAL ROLE "storvex_web03_app";
DO $verify$ BEGIN
 IF public."marketplaceBuyerRefundProgressByTrackingToken"(repeat('02',32)) <> 'SUCCEEDED'
  THEN RAISE EXCEPTION 'STOP: SUCCEEDED mismatch'; END IF;
END $verify$;
RESET ROLE;
UPDATE public."MarketplaceRefund" SET status='FAILED',"completedAt"=NULL WHERE id='web04-refund-local-test';
SET LOCAL ROLE "storvex_web03_app";
DO $verify$ BEGIN
 IF public."marketplaceBuyerRefundProgressByTrackingToken"(repeat('02',32)) <> 'FAILED'
  THEN RAISE EXCEPTION 'STOP: FAILED mismatch'; END IF;
END $verify$;
RESET ROLE;
UPDATE public."MarketplaceRefund" SET status='CANCELLED' WHERE id='web04-refund-local-test';
SET LOCAL ROLE "storvex_web03_app";
DO $verify$ BEGIN
 IF public."marketplaceBuyerRefundProgressByTrackingToken"(repeat('02',32)) <> 'CANCELLED'
  THEN RAISE EXCEPTION 'STOP: CANCELLED mismatch'; END IF;
END $verify$;
RESET ROLE;
-- Payment-attempt transition guard MUST reject tampering with verified evidence.
-- Catch exactly the expected database error; unexpected acceptance or other
-- errors fail the test. The failed UPDATE is contained in a PL/pgSQL subtransaction.
DO $guard$
BEGIN
 BEGIN
  UPDATE public."MarketplacePaymentAttempt" SET status='FAILED' WHERE id='web03-attempt-2';
  RAISE EXCEPTION 'STOP: VERIFIED payment attempt was illegally reopened';
 EXCEPTION WHEN OTHERS THEN
  IF SQLERRM <> 'MARKETPLACE_PAYMENT_ATTEMPT_TRANSITION_DENIED' THEN
   RAISE;
  END IF;
 END;
END $guard$;
SET LOCAL ROLE "storvex_web03_app";
DO $verify$ BEGIN
 IF public."marketplaceBuyerRefundProgressByTrackingToken"(repeat('02',32)) <> 'CANCELLED'
  THEN RAISE EXCEPTION 'STOP: rejected attempt update altered refund result'; END IF;
END $verify$;
RESET ROLE;
ROLLBACK;
SQL
assert_result "$T2" 'NONE_RECORDED'
# Rollback the function itself inside a transaction, verify absence, then roll back removal.
echo '=== TEST TRANSACTIONAL FUNCTION REMOVAL AND RESTORATION ==='
pg <<'SQL'
BEGIN;
DROP FUNCTION public."marketplaceBuyerRefundProgressByTrackingToken"(text);
DO $r$ BEGIN
 IF to_regprocedure('public."marketplaceBuyerRefundProgressByTrackingToken"(text)') IS NOT NULL
 THEN RAISE EXCEPTION 'STOP: function removal failed'; END IF;
END $r$;
ROLLBACK;
SQL
assert_result "$T2" 'NONE_RECORDED'
echo 'PASS: Refund authorization, status cases, cross-tenant isolation and rollback verified'
echo 'PRIVATE CLUSTER REMAINS OFFLINE / NO FINANCIAL ACTIVATION'
