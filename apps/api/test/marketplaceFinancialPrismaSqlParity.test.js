"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const schema = fs.readFileSync(
  path.join(root, "prisma/schema.prisma"), "utf8"
);
const sql = fs.readFileSync(
  path.join(
    root,
    "src/modules/marketplace/marketplaceFinancialLifecycleDraft.sql"
  ), "utf8"
);

const models = [
  "MarketplacePaymentIntent",
  "MarketplacePaymentAttempt",
  "MarketplaceVerifiedTransaction",
  "MarketplaceRefund",
  "MarketplaceSettlement",
  "MarketplaceSettlementItem",
  "MarketplaceReconciliation",
];

for (const name of models) {
  test(`${name}: Prisma and SQL definitions exist`, () => {
    assert.match(schema, new RegExp(`\\bmodel ${name} \\{`));
    assert.ok(sql.includes(`CREATE TABLE public."${name}"`));
    assert.match(
      sql,
      new RegExp(`ALTER TABLE public\\."${name}"\\s+ENABLE ROW LEVEL SECURITY`)
    );
    assert.match(
      sql,
      new RegExp(`ALTER TABLE public\\."${name}"\\s+FORCE ROW LEVEL SECURITY`)
    );
    assert.ok(
      sql.includes(`REVOKE ALL ON public."${name}" FROM PUBLIC`)
    );
  });
}

const protections = [
  /CREATE UNIQUE INDEX "MPAttempt_provider_transaction_unique"[\s\S]*?WHERE "providerTransactionId" IS NOT NULL;/,
  /CREATE UNIQUE INDEX "MPRefund_provider_ref_unique"[\s\S]*?WHERE "providerRefundId" IS NOT NULL;/,
  /CREATE UNIQUE INDEX "MPVerified_provider_transaction_unique"/,
  /CREATE UNIQUE INDEX "MPSettlementItem_once"/,
  /CREATE UNIQUE INDEX "MPReconciliation_reference_unique"/,
];

test("SQL-only uniqueness protections remain", () => {
  for (const expression of protections) {
    assert.match(sql, expression);
  }
});

test("BIGINT monetary columns remain represented in Prisma", () => {
  for (const name of models) {
    const match = schema.match(
      new RegExp(`model ${name} \\{([\\s\\S]*?)\\n\\}`)
    );
    assert.ok(match);
    assert.match(match[1], /\bBigInt\b/);
  }
});

test("no SQL draft activates financial permissions", () => {
  assert.doesNotMatch(sql, /\bGRANT\s+(?:ALL|SELECT|INSERT|UPDATE|DELETE)\b/i);
});
