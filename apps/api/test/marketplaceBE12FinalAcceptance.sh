#!/usr/bin/env bash
set -euo pipefail
umask 077

cd "$(dirname "${BASH_SOURCE[0]}")/../../.."

echo '=== STORVEX / BE-12 BACKEND INTEGRATION ACCEPTANCE ==='
echo 'BACKEND LOCAL ONLY / NO FINANCIAL ACTIVATION'

test "$(git branch --show-current)" = 'fix/flutterwave-renewal-concurrency-2026-10-27'

if test -n "$(git diff --cached --name-only)"; then
  echo 'STOP: Staged changes exist; review them before BE-12 acceptance.'
  exit 1
fi

test -f apps/api/src/app.js
test -f apps/api/test/marketplaceBE11Final.postgres.sh
test -f apps/api/test/marketplaceBE12BackendContract.test.js

git diff --check
node --check apps/api/src/app.js
node --check apps/api/src/modules/marketplace/marketplaceBE11Operational.routes.js
node --check apps/api/test/marketplaceBE12BackendContract.test.js
bash -n apps/api/test/marketplaceBE11Final.postgres.sh

echo '=== CONTRACT AND PERMISSION MATRIX ==='
node --test apps/api/test/marketplaceBE12BackendContract.test.js

echo '=== ALL BACKEND NODE REGRESSION TESTS ==='
# Run the entire committed API Node test collection, including auth, public
# marketplace, payments, ledger, platform and legacy subscription regressions.
# No test is allowed to silently disappear from the command selection.
# Use git-tracked root-level tests, not unrelated pre-existing untracked drafts.
# The newly installed BE-12 contract is included explicitly.
mapfile -d '' -t tracked_tests < <(
  git ls-files -z -- 'apps/api/test/*.test.js'
)
test "${#tracked_tests[@]}" -ge 100 || {
  echo 'STOP: Unexpectedly small backend regression collection'
  exit 1
}
NODE_ENV=test FLUTTERWAVE_LIVE_ENABLED=false \
node --test "${tracked_tests[@]}" \
  apps/api/test/marketplaceBE12BackendContract.test.js

echo '=== DISPOSABLE REAL POSTGRESQL INTEGRATED REGRESSION ==='
# This pre-existing BE11 harness runs BE08/09/10/11 in isolated disposable
# real-schema PostgreSQL and verifies restricted roles, replay and rollback.
timeout 240s bash apps/api/test/marketplaceBE11Final.postgres.sh

echo '=== BE-12 ACCEPTANCE PASSED ==='
echo 'NOT A PRODUCTION RELEASE OR MIGRATION'
echo 'NO LIVE PAYMENT / REFUND / PAYOUT / TRANSFER'
echo 'REPORTING AND RECOVERY FLAGS UNCHANGED'
