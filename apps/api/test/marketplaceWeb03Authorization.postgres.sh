#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$HOME/Projects/storvex"
DB='storvex_web03_acceptance_disposable'
ROLE="$(id -un)"
CREATED_DB=0
CREATED_ROLE=0
CREATED_OWNER=0
OWNER='storvex_web03_protected_reader_owner'
POSTGRES='sudo -n -u postgres'
cleanup(){
  local status=$?
  trap - EXIT
  set +e
  if [ "$CREATED_DB" -eq 1 ]; then
    $POSTGRES dropdb --if-exists -- "$DB"
    if [ $? -ne 0 ]; then echo "WARNING: Manual cleanup required for test database $DB"; status=1; fi
  fi
  if [ "$CREATED_OWNER" -eq 1 ]; then
    $POSTGRES psql -X -w -q -v ON_ERROR_STOP=1 -d postgres -v owner="$OWNER" \
      <<< 'DROP ROLE :"owner";' >/dev/null
    if [ $? -ne 0 ]; then echo 'WARNING: Disposable function-owner role cleanup failed'; status=1; fi
  fi
  if [ "$CREATED_ROLE" -eq 1 ]; then
    $POSTGRES psql -X -w -q -v ON_ERROR_STOP=1 -d postgres -v role="$ROLE" \
      <<< 'DROP ROLE :"role";' >/dev/null
    if [ $? -ne 0 ]; then echo "WARNING: Manual cleanup required for test-only role $ROLE"; status=1; fi
  fi
  if [ "$status" -eq 0 ]; then echo 'PASS: Acceptance completed; disposable database and function owner removed'; else echo 'STOP: Acceptance failed; inspect output and cleanup warnings'; fi
  exit "$status"
}
trap cleanup EXIT
echo '=== STORVEX / WEB-03 PERMANENT AUTH ACCEPTANCE ==='
PACKAGE_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
echo 'DISPOSABLE DATABASE / NO LIVE FINANCE / NO DEPLOYMENT'
test "$(git branch --show-current)" = 'fix/flutterwave-renewal-concurrency-2026-10-27'
test "$(git rev-parse --short HEAD)" = '4fd8219'
python3 - <<'STAGED_CHECK'
import subprocess

expected = {
    "apps/api/test/marketplaceWeb03Authorization.postgres.sh",
    "apps/api/test/marketplaceWeb03Authorization.runner.js",
}

actual = set(subprocess.check_output(
    ["git", "diff", "--cached", "--name-only"],
    text=True
).splitlines())

if actual != expected:
    raise SystemExit("STOP: Unexpected staged files")

print("PASS: WEB-03 staging scope verified")
STAGED_CHECK
test "$ROLE" = 'rurangwa' || { echo 'STOP: Unexpected local user'; exit 1; }
# Verify existing role has no elevated attributes or memberships.
ROLE_FLAGS="$($POSTGRES psql -X -w -At -v ON_ERROR_STOP=1 -d postgres -v role="$ROLE" \
  -c "SELECT rolcanlogin::int, rolsuper::int, rolcreatedb::int, rolcreaterole::int, rolreplication::int FROM pg_roles WHERE rolname = 'rurangwa'" )"
test "$ROLE_FLAGS" = '1|0|0|0|0' || { echo 'STOP: App role must be nonprivileged'; exit 1; }
MEMBERS="$($POSTGRES psql -X -w -At -v ON_ERROR_STOP=1 -d postgres -v role="$ROLE" \
  -c "SELECT count(*) FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member WHERE r.rolname='rurangwa'")"
test "$MEMBERS" = 0 || { echo 'STOP: App role has memberships'; exit 1; }
OWNER_EXISTS="$($POSTGRES psql -X -w -At -v ON_ERROR_STOP=1 -d postgres \
  -c "SELECT count(*) FROM pg_roles WHERE rolname='storvex_web03_protected_reader_owner'")"
test "$OWNER_EXISTS" = 0 || { echo 'STOP: Disposable function owner role already exists'; exit 1; }
test -d 'apps/api/node_modules/@prisma/client'
test -f 'apps/api/src/modules/marketplace/marketplaceBuyerVerifiedPaymentRead.js'
test -f 'apps/api/src/modules/marketplace/marketplace.tracking.service.js'
# The test role and test database names must not collide with preexisting resources.
EXISTS="$($POSTGRES psql -X -w -At -v ON_ERROR_STOP=1 -d postgres \
  -c "SELECT count(*) FROM pg_database WHERE datname = '$DB';")"
test "$EXISTS" = 0 || { echo 'STOP: Test database already exists'; exit 1; }
EXISTS="$($POSTGRES psql -X -w -At -v ON_ERROR_STOP=1 -d postgres \
  -c "SELECT count(*) FROM pg_roles WHERE rolname = '$ROLE';")"
test "$EXISTS" = 1 || { echo 'STOP: Expected existing app test role'; exit 1; }
echo '=== CREATE ISOLATED DB AND NO-PASSWORD LOCAL TEST ROLE ==='
echo 'PASS: Reusing restricted app test role'; CREATED_ROLE=0
$POSTGRES createdb -- "$DB"
CREATED_DB=1
$POSTGRES psql -X -w -q -v ON_ERROR_STOP=1 -d postgres -v owner="$OWNER" \
  <<< 'CREATE ROLE :"owner" NOLOGIN BYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT;'
CREATED_OWNER=1
# Run approved-for-test migration scripts only in this disposable DB.
echo '=== INSTALL SCHEMA IN DISPOSABLE DB ONLY ==='
python3 - <<'PY' | $POSTGRES psql -X -w -q -v ON_ERROR_STOP=1 -d "$DB" -P pager=off
from pathlib import Path
import re
files=sorted(Path('apps/api/prisma/migrations').glob('*/migration.sql'))
if len(files)!=28: raise SystemExit('STOP: Expected 28 migrations')
unsafe=re.compile(r'(?im)^\s*(?:CREATE\s+DATABASE\b|DROP\s+DATABASE\b|CREATE\s+INDEX\s+CONCURRENTLY\b|VACUUM\b|ALTER\s+SYSTEM\b|COMMIT\b|ROLLBACK\b|BEGIN\s*;|START\s+TRANSACTION\b|\\)')
body=[]
for p in files:
 s=p.read_text()
 if unsafe.search(s): raise SystemExit('STOP: Non-transactional migration: '+p.parent.name)
 body.append(s)
print(r'\set ON_ERROR_STOP on')
print('BEGIN; SET LOCAL statement_timeout = \'120s\'; SET LOCAL lock_timeout = \'5s\';')
for s in body: print(s)
print('COMMIT;')
PY
echo '=== LOAD TEST-ONLY ORDERS AND VERIFIED TRANSACTIONS ==='
$POSTGRES psql -X -w -q -v ON_ERROR_STOP=1 -d "$DB" <<'SQL'
BEGIN;
INSERT INTO public."Tenant" ("id","name","email","phone") VALUES
('web03-tenant-a','WEB03 Seller A','a@example.invalid','+250700000001'),
('web03-tenant-b','WEB03 Seller B','b@example.invalid','+250700000002');
INSERT INTO public."MarketplaceRequest" ("id","tenantId","requestNumber","trackingToken","clientRequestId","preferredContact","fulfilmentMethod","paymentMethod","customerName","currency","subtotal","deliveryFee","total","sellerNameSnapshot")
SELECT 'web03-order-'||n,CASE WHEN n=5 THEN 'web03-tenant-b' ELSE 'web03-tenant-a' END,'WEB03-'||n,repeat(lpad(n::text,2,'0'),32),'web03-client-'||n,'WHATSAPP','PICKUP','PAY_ON_PICKUP','Simulated Buyer','RWF',125000,0,125000,'WEB03 Test Seller' FROM generate_series(1,5) n;
INSERT INTO public."MarketplacePaymentIntent" ("id","tenantId","requestId","idempotencyKey","countryCode","currency","amount","status")
SELECT 'web03-intent-'||n,CASE WHEN n=5 THEN 'web03-tenant-b' ELSE 'web03-tenant-a' END,'web03-order-'||n,'web03-key-'||n,'RW','RWF',125000,CASE n WHEN 1 THEN 'CREATED' WHEN 2 THEN 'PAID' WHEN 3 THEN 'FAILED' WHEN 4 THEN 'CANCELLED' ELSE 'PAID' END FROM generate_series(1,5) n;
INSERT INTO public."MarketplacePaymentAttempt" ("id","tenantId","intentId","provider","checkoutReference","providerTransactionId","amount","currency","status","verifiedAt")
SELECT 'web03-attempt-'||n,CASE WHEN n=5 THEN 'web03-tenant-b' ELSE 'web03-tenant-a' END,'web03-intent-'||n,'flutterwave','web03-checkout-'||n,'web03-provider-'||n,125000,'RWF','VERIFIED',CURRENT_TIMESTAMP FROM (VALUES (2),(5)) selected(n);
INSERT INTO public."MarketplaceVerifiedTransaction" ("id","tenantId","intentId","attemptId","provider","providerTransactionId","amount","currency","verifiedAt","evidence")
SELECT 'web03-tx-'||n,CASE WHEN n=5 THEN 'web03-tenant-b' ELSE 'web03-tenant-a' END,'web03-intent-'||n,'web03-attempt-'||n,'flutterwave','web03-provider-'||n,125000,'RWF',CURRENT_TIMESTAMP,'{"testOnly":true}'::jsonb FROM (VALUES (2),(5)) selected(n);
COMMIT;
SQL
# Grant only reads, and only on the disposable DB. No password or superuser privileges.
$POSTGRES psql -X -w -q -v ON_ERROR_STOP=1 -d "$DB" -v role="$ROLE" <<'SQL'
GRANT CONNECT ON DATABASE storvex_web03_acceptance_disposable TO :"role";
GRANT USAGE ON SCHEMA public TO :"role";
GRANT SELECT ON
 public."MarketplaceRequest",
 public."MarketplaceRequestItem",
 public."Branch",
 public."Sale"
TO :"role";
SQL
# Ensure the PostgreSQL role cannot write to the disposable database.
$POSTGRES psql -X -w -q -v ON_ERROR_STOP=1 -d "$DB" -v role="$ROLE" <<'SQL'
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
SQL
# The NOLOGIN owner is the sole ability to read forced-RLS financial rows.
# App role has only EXECUTE and cannot directly inspect private finance.
echo '=== INSTALL PERSISTENT DESIGN INSIDE DISPOSABLE DB ONLY ==='
$POSTGRES psql -X -w -q -v ON_ERROR_STOP=1 -d "$DB" -v owner="$OWNER" -v role="$ROLE" <<'SQL'
BEGIN;
GRANT USAGE ON SCHEMA public TO :"owner";
GRANT SELECT ON public."MarketplaceRequest", public."MarketplacePaymentIntent",
  public."MarketplacePaymentAttempt", public."MarketplaceVerifiedTransaction",
  public."MarketplaceRefund" TO :"owner";
REVOKE ALL ON public."MarketplacePaymentIntent", public."MarketplacePaymentAttempt",
  public."MarketplaceVerifiedTransaction", public."MarketplaceRefund" FROM :"role";
COMMIT;
SQL
$POSTGRES psql -X -w -q -v ON_ERROR_STOP=1 -d "$DB" < \
  "apps/api/prisma/review-proposals/marketplace-web03-buyer-payment-read.sql"
$POSTGRES psql -X -w -q -v ON_ERROR_STOP=1 -d "$DB" -v owner="$OWNER" -v role="$ROLE" <<'SQL'
BEGIN;
ALTER FUNCTION public."marketplaceBuyerPaymentStatusByTrackingToken"(text) OWNER TO :"owner";
GRANT EXECUTE ON FUNCTION public."marketplaceBuyerPaymentStatusByTrackingToken"(text) TO :"role";
COMMIT;
SQL
# Positive and negative privilege assertions; no temporary RLS policy exists.
$POSTGRES psql -X -w -q -v ON_ERROR_STOP=1 -d "$DB" -v role="$ROLE" <<'SQL'
DO $test$
BEGIN
 IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename IN
  ('MarketplacePaymentIntent','MarketplacePaymentAttempt','MarketplaceVerifiedTransaction','MarketplaceRefund')) THEN
  RAISE EXCEPTION 'STOP: Financial tables received RLS policies';
 END IF;
END;
$test$;
SQL
# Run as repo owner, with socket peer auth. Never import repo's .env.
NODE_BIN="$(command -v node)"
export DATABASE_URL="postgresql://$ROLE@localhost/$DB?host=/var/run/postgresql"
export DIRECT_URL="$DATABASE_URL"
export STORVEX_WEB03_ROLE="$ROLE"
export MARKETPLACE_VERIFIED_PAYMENT_STATUS_READ_ENABLED=true
export API_METRICS_ENABLED=false
export NODE_ENV=test
# Unlike application runtime, test deliberately verifies only the isolated data source.
echo '=== REAL PRISMA PAYMENT STATUS + BUYER TRACKING ==='
"$NODE_BIN" "$(dirname "${BASH_SOURCE[0]}")/marketplaceWeb03Authorization.runner.js"
echo '=== WEB-03 SECURITY REGRESSION ==='
node --test \
 apps/api/test/marketplaceWeb03AuthorizedPaymentRead.test.js \
 apps/api/test/marketplaceWeb03BuyerPaymentStatus.test.js \
 apps/api/test/marketplaceWeb03VerifiedPaymentRead.test.js \
 apps/api/test/marketplaceTracking.test.js \
 apps/api/test/marketplacePaymentStateMachine.test.js \
 apps/api/test/marketplacePaymentEvidence.test.js
echo '=== WEB-03 WEBSITE PRODUCTION BUILD ==='
pnpm --filter @storvex/web build
echo '=== WEB-03 AUTHORIZATION ACCEPTANCE PASSED / CLEANUP FOLLOWS ==='
