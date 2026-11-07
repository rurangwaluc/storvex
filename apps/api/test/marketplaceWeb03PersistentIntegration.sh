#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$HOME/Projects/storvex"

printf '%s\n' '=== STORVEX WEB-03 / ISOLATED PERSISTENT INTEGRATION + ROLLBACK ===' \
 'SEPARATE LOCAL POSTGRESQL CLUSTER / NO PRODUCTION OR SHARED DATABASE CHANGES'
BRANCH='fix/flutterwave-renewal-concurrency-2026-10-27'
test "$(git branch --show-current)" = "$BRANCH"
test "$(git rev-parse --short HEAD)" = 'c95c8e0'
test -z "$(git diff --cached --name-only)"

SQL='apps/api/prisma/review-proposals/marketplace-web03-buyer-payment-read.sql'
PARITY='apps/api/prisma/review-proposals/marketplace-web03-intent-schema-parity.sql'
HARNESS='apps/api/test/marketplaceWeb03Authorization.postgres.sh'
RUNNER='apps/api/test/marketplaceWeb03Authorization.runner.js'
DOC='apps/api/prisma/review-proposals/WEB03_PERSISTENT_INTEGRATION_EVIDENCE.md'
FINAL_SCRIPT='apps/api/test/marketplaceWeb03PersistentIntegration.sh'
for f in "$SQL" "$PARITY" "$HARNESS" "$RUNNER"; do test -s "$f"; done
test ! -e "$DOC" && test ! -e "$FINAL_SCRIPT"
test -z "$(git diff --name-only -- "$SQL" "$PARITY" "$HARNESS" "$RUNNER")"
test -z "$(git diff --cached --name-only -- "$SQL" "$PARITY" "$HARNESS" "$RUNNER")"

# This is a *separate PostgreSQL instance*, not another database in the
# existing multi-project instance. A BYPASSRLS function owner is cluster-wide;
# creating it on the shared server would be an unsafe privilege escalation.
BIN='/usr/lib/postgresql/15/bin'
test -x "$BIN/initdb" && test -x "$BIN/pg_ctl" && test -x "$BIN/psql"
test "$(id -u)" -ne 0
ROOT="$HOME/.local/share/storvex/web03-integration-isolated"
DATA="$ROOT/data"; SOCK="$ROOT/socket"; LOG="$ROOT/postgres.log"
PORT=55483
DB='storvex_web03_integration'
APP='storvex_web03_app'
OWNER='storvex_web03_integration_owner'
# Never reuse or change any existing data/cluster directory.
test ! -e "$ROOT" || { echo "STOP: Dedicated integration path already exists: $ROOT"; exit 1; }
# Socket is accessible only to this OS user; no TCP listening.
mkdir -p "$ROOT" "$SOCK"
chmod 700 "$ROOT" "$SOCK"
CREATED=1; STARTED=0; SUCCESS=0
TMP="$(mktemp -d /tmp/storvex-web03-persist-XXXXXX)"
finish(){
  local code=$?
  trap - EXIT
  set +e
  if [ "$STARTED" -eq 1 ]; then
    "$BIN/pg_ctl" -D "$DATA" -m fast -w stop >/dev/null 2>&1 || {
       echo 'WARNING: Isolated PostgreSQL did not stop; inspect dedicated cluster'; code=1;
    }
  fi
  rm -rf -- "$TMP"
  if [ "$SUCCESS" -ne 1 ]; then
    # Only remove our newly created dedicated cluster, never a shared database.
    if [ "$CREATED" -eq 1 ] && [ "$STARTED" -eq 0 ]; then
      rm -rf -- "$ROOT"
    else
      echo "STOP: Preserve $ROOT for manual inspection; no shared database touched"
    fi
    echo 'STOP: WEB-03 integration not approved, no source committed'
  fi
  exit "$code"
}
trap finish EXIT

# A fresh isolated cluster with trust auth ONLY for private unix socket and
# listen_addresses=''; the client never imports any project .env.
"$BIN/initdb" -D "$DATA" -A trust --no-instructions >/dev/null
cat >> "$DATA/postgresql.conf" <<EOF
listen_addresses = ''
unix_socket_directories = '$SOCK'
unix_socket_permissions = 0700
port = $PORT
max_connections = 20
EOF
"$BIN/pg_ctl" -D "$DATA" -l "$LOG" -o "-c listen_addresses=''" -w start >/dev/null
STARTED=1
PSQL=("$BIN/psql" -X -w -v ON_ERROR_STOP=1 -h "$SOCK" -p "$PORT" -U "$(id -un)")
pg(){ "${PSQL[@]}" -d "$DB" "$@"; }
admin(){ "${PSQL[@]}" -d postgres "$@"; }

printf '%s\n' '=== CREATE ISOLATED DATABASE AND ROLES ==='
admin -v db="$DB" -v app="$APP" -v owner="$OWNER" <<'SQL'
CREATE ROLE :"app" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS;
CREATE ROLE :"owner" NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT BYPASSRLS;
CREATE DATABASE :"db";
REVOKE CONNECT ON DATABASE :"db" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db" TO :"app";
SQL

printf '%s\n' '=== APPLY ALL 28 EXISTING MIGRATIONS, TRANSACTIONALLY ==='
python3 - <<'PY' | pg -q
from pathlib import Path
import re
files=sorted(Path('apps/api/prisma/migrations').glob('*/migration.sql'))
if len(files)!=28: raise SystemExit(f'STOP: expected 28 migrations; found {len(files)}')
unsafe=re.compile(r'(?im)^\s*(?:CREATE\s+DATABASE\b|DROP\s+DATABASE\b|CREATE\s+INDEX\s+CONCURRENTLY\b|VACUUM\b|ALTER\s+SYSTEM\b|COMMIT\b|ROLLBACK\b|BEGIN\s*;|START\s+TRANSACTION\b|\\)')
print('BEGIN; SET LOCAL statement_timeout = \'120s\'; SET LOCAL lock_timeout = \'5s\';')
for path in files:
 s=path.read_text()
 if unsafe.search(s): raise SystemExit('STOP: unsafe migration: '+str(path))
 print(s)
print('COMMIT;')
PY
printf '%s\n' '=== APPLY PRISMA SCHEMA PARITY TO ISOLATED DATABASE ==='
pg -q -1 < "$PARITY"

# Extract the exact already-proven simulated fixtures from the committed
# acceptance harness. Never invent different sample payment evidence.
python3 - "$HARNESS" "$TMP/fixtures.sql" <<'PY'
from pathlib import Path
import sys
s=Path(sys.argv[1]).read_text()
a=s.index("echo '=== LOAD TEST-ONLY ORDERS AND VERIFIED TRANSACTIONS ==='")
a=s.index("<<'SQL'",a)+len("<<'SQL'")+1
b=s.index('\nSQL',a)
fixtures=s[a:b]
for token in ['web03-tenant-a','web03-tenant-b','web03-order-','web03-intent-']:
 if token not in fixtures: raise SystemExit('STOP: unexpected fixture content')
Path(sys.argv[2]).write_text(fixtures+'\n')
PY
printf '%s\n' '=== LOAD VERIFIED TEST FIXTURES ==='
pg -q < "$TMP/fixtures.sql"

printf '%s\n' '=== LEAST-PRIVILEGE INSTALLATION (PRIVATE CLUSTER ONLY) ==='
pg -v app="$APP" -v owner="$OWNER" <<'SQL'
BEGIN;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO :"app", :"owner";
GRANT SELECT ON public."MarketplaceRequest", public."MarketplaceRequestItem",
  public."Branch", public."Sale" TO :"app";
GRANT SELECT ON public."MarketplaceRequest", public."MarketplacePaymentIntent",
  public."MarketplacePaymentAttempt", public."MarketplaceVerifiedTransaction",
  public."MarketplaceRefund" TO :"owner";
REVOKE ALL ON public."MarketplacePaymentIntent", public."MarketplacePaymentAttempt",
  public."MarketplaceVerifiedTransaction", public."MarketplaceRefund" FROM :"app";
COMMIT;
SQL
# The CREATE and EXECUTE grants happen in one atomic transaction.
{
 printf 'BEGIN;\n'
 cat "$SQL"
 printf '\nALTER FUNCTION public."marketplaceBuyerPaymentStatusByTrackingToken"(text) OWNER TO "%s";\n' "$OWNER"
 printf 'REVOKE ALL ON FUNCTION public."marketplaceBuyerPaymentStatusByTrackingToken"(text) FROM PUBLIC;\n'
 printf 'GRANT EXECUTE ON FUNCTION public."marketplaceBuyerPaymentStatusByTrackingToken"(text) TO "%s";\n' "$APP"
 printf 'COMMIT;\n'
} | pg -q

printf '%s\n' '=== REUSE COMMITTED PRISMA/TRACKING TESTS AGAINST PERSISTENT CLUSTER ==='
# Runner is patched in a private temp copy only; repository originals unchanged.
python3 - "$RUNNER" "$TMP/runner.js" "$DB" "$APP" "$OWNER" <<'PY'
from pathlib import Path
import sys
source=Path(sys.argv[1]).read_text()
replacements={
  'storvex_web03_acceptance_disposable':sys.argv[3],
  'storvex_web03_protected_reader_owner':sys.argv[5],
}
for old,new in replacements.items():
 if old not in source: raise SystemExit('STOP: missing expected runner anchor '+old)
 source=source.replace(old,new)
Path(sys.argv[2]).write_text(source)
PY
# temp runner uses process.cwd() and loads Prisma/client from source repo.
export DATABASE_URL="postgresql://$APP@localhost:$PORT/$DB?host=$SOCK"
export DIRECT_URL="$DATABASE_URL"
export STORVEX_WEB03_ROLE="$APP"
export MARKETPLACE_VERIFIED_PAYMENT_STATUS_READ_ENABLED=true
export API_METRICS_ENABLED=false
export NODE_ENV=test
node "$TMP/runner.js"

printf '%s\n' '=== TRANSACTIONAL ROLLBACK TEST ==='
pg -v app="$APP" <<'SQL'
BEGIN;
REVOKE EXECUTE ON FUNCTION public."marketplaceBuyerPaymentStatusByTrackingToken"(text) FROM :"app";
DROP FUNCTION public."marketplaceBuyerPaymentStatusByTrackingToken"(text);
COMMIT;
DO $check$
BEGIN
 IF to_regprocedure('public."marketplaceBuyerPaymentStatusByTrackingToken"(text)') IS NOT NULL THEN
   RAISE EXCEPTION 'STOP: rollback failed to remove function';
 END IF;
END $check$;
SQL
# Verify the restricted app cannot resolve the removed function.
if "${PSQL[@]}" -d "$DB" -U "$APP" -At -c \
  'SELECT public."marketplaceBuyerPaymentStatusByTrackingToken"(repeat('\''02'\'',32));' \
  > "$TMP/denied.out" 2>&1; then
  echo 'STOP: rollback left callable status function'; exit 1
fi
printf '%s\n' 'PASS: Function rollback and unavailable app call verified'

printf '%s\n' '=== RESTORE REVIEWED FUNCTION AND VERIFY AGAIN ==='
{
 printf 'BEGIN;\n'; cat "$SQL"
 printf '\nALTER FUNCTION public."marketplaceBuyerPaymentStatusByTrackingToken"(text) OWNER TO "%s";\n' "$OWNER"
 printf 'REVOKE ALL ON FUNCTION public."marketplaceBuyerPaymentStatusByTrackingToken"(text) FROM PUBLIC;\n'
 printf 'GRANT EXECUTE ON FUNCTION public."marketplaceBuyerPaymentStatusByTrackingToken"(text) TO "%s";\n' "$APP"
 printf 'COMMIT;\n'
} | pg -q
node "$TMP/runner.js"

# Leave the integration instance OFFLINE, but preserve its isolated files for
# review. No service registration, deploy, or payment-feature activation.
"$BIN/pg_ctl" -D "$DATA" -m fast -w stop >/dev/null
STARTED=0

printf '%s\n' '=== SAVE REVIEW EVIDENCE + SCOPED PROCEDURE ==='
SHA_SQL="$(sha256sum "$SQL" | cut -d' ' -f1)"
SHA_PARITY="$(sha256sum "$PARITY" | cut -d' ' -f1)"
cat > "$DOC" <<EOF
# WEB-03 — Dedicated persistent integration verification

Result: **PASS in a dedicated offline local PostgreSQL 15 cluster**. This is technical acceptance evidence, **not production database/security-owner approval**.

- Source commit before run: \`c95c8e0\`.
- Cluster: \`~/.local/share/storvex/web03-integration-isolated\` (private, stopped after tests).
- Only private Unix socket; TCP disabled; no shared PostgreSQL role modified.
- Dedicated database: \`$DB\`; dedicated restricted app role: \`$APP\`.
- Dedicated NOLOGIN BYPASSRLS function owner: \`$OWNER\`, created **only inside the private cluster**.
- All 28 repository migrations and review-only commission parity SQL applied to the dedicated integration database.
- Protected SQL SHA-256: \`$SHA_SQL\`.
- Parity SQL SHA-256: \`$SHA_PARITY\`.
- Prisma payment read and buyer tracking with PENDING/SUCCESS/FAILED/CANCELLED, token authorization, role privileges, forced RLS and private-evidence exclusion: PASS.
- Transactional function/grant rollback, absent-function denied read, restore of reviewed function and repeat Prisma verification: PASS.
- \`MARKETPLACE_VERIFIED_PAYMENT_STATUS_READ_ENABLED=true\` was set **only for the isolated test process**. No app configuration changed; production financial operations remain disabled.
- No existing shared database, production server, migration history or unrelated repository files changed.

**Remaining completion gate:** A responsible database/security owner must explicitly approve the target environment's least-privilege function ownership, BYPASSRLS requirement, installation/rollback procedure and release boundary. This private-cluster result does not authorize installing into \`storvex_local\` or production. Keep WEB-03 unchecked until the agreed final authorization gate is met; WEB-04 on hold.
EOF
# Save the exact verified procedure alongside evidence for repeatability.
cp -- "$0" "$FINAL_SCRIPT"
bash -n "$FINAL_SCRIPT"
git add -- "$DOC" "$FINAL_SCRIPT"
git diff --cached --check
python3 - "$DOC" "$FINAL_SCRIPT" <<'PY'
import subprocess,sys
expected=set(sys.argv[1:])
actual=set(subprocess.check_output(['git','diff','--cached','--name-only'],text=True).splitlines())
if actual!=expected:raise SystemExit('STOP: commit scope mismatch: '+repr(actual ^ expected))
print('PASS: Only two WEB-03 integration documentation/procedure files staged')
PY
git commit -m 'test(marketplace): verify WEB-03 isolated persistent authorization and rollback'
SUCCESS=1
printf '%s\n' '=== WEB-03 INTEGRATION VERIFIED AND COMMITTED ===' \
 'ISOLATED DATABASE PRESERVED OFFLINE / NO SHARED ROLE CHANGES / NO LIVE FINANCE' \
 'FORMAL TARGET AUTHORIZATION APPROVAL REMAINS OPEN / WEB-03 UNCHECKED'
