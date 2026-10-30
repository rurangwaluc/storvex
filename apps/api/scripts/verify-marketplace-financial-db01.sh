#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../../.."

echo "=== DB-01 / PRISMA VALIDATION ==="
(
  cd apps/api
  pnpm exec prisma validate --schema prisma/schema.prisma
)

echo "=== DB-01 / FINANCIAL REGRESSIONS ==="

NODE_ENV=test node --test \
  apps/api/test/marketplaceSellerPayableDraft.test.js \
  apps/api/test/marketplaceSellerPayableEvidenceDraft.test.js \
  apps/api/test/marketplaceSellerPayableReaderDraft.test.js \
  apps/api/test/marketplaceFinancialPrismaSqlParity.test.js \
  apps/api/test/marketplaceSellerPayableReviewBoundary.test.js \
  apps/api/test/marketplaceFinancialEvidenceBindingDraft.test.js \
  apps/api/test/marketplaceFinancialPolicyBindingReview.test.js \
  apps/api/test/marketplaceAuthenticatedFinancialReadDraft.test.js \
  apps/api/test/marketplaceProtectedLedgerReadDraft.test.js

echo "=== DB-01 / FINANCIAL SAFETY FLAGS ==="

node <<'JS'
const assert = require("node:assert/strict");

const {
  createMarketplaceFinancialConnectionDraft
} = require(
  "./apps/api/src/modules/marketplace/marketplaceFinancialConnectionDraft"
);

const connection = createMarketplaceFinancialConnectionDraft();
const status = connection.status;

assert.equal(status.reviewOnly, true);

for (const key of [
  "connectionEnabled",
  "financialOperationsEnabled",
  "settlementChangesEnabled",
  "splitCheckoutEnabled",
  "payoutEnabled",
  "ledgerPostingEnabled"
]) {
  assert.equal(status[key], false);
}

for (const method of ["connect", "transaction", "execute"]) {
  assert.throws(
    () => connection[method](),
    error => error.code === "MARKETPLACE_FINANCIAL_DB_DISABLED"
  );
}

console.log("PASS: Financial connection remains fail-closed.");
JS

echo "=== DB-01 SOURCE ACCEPTANCE PASSED ==="
echo "NOTE: Live database authorization is a separate requirement."
