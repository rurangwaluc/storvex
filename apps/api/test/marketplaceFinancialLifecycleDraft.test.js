"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const sql = fs.readFileSync(
  path.join(
    __dirname,
    "../src/modules/marketplace/marketplaceFinancialLifecycleDraft.sql"
  ),
  "utf8"
);

const tables = [
  "MarketplacePaymentIntent",
  "MarketplacePaymentAttempt",
  "MarketplaceVerifiedTransaction",
  "MarketplaceRefund",
  "MarketplaceSettlement",
  "MarketplaceSettlementItem",
  "MarketplaceReconciliation",
];

for (const name of tables) {
  test(`${name} has a dedicated table`, () => {
    assert.match(
      sql,
      new RegExp(`CREATE TABLE public\\."${name}"`)
    );
  });

  test(`${name} has forced RLS`, () => {
    assert.match(
      sql,
      new RegExp(
        `ALTER TABLE public\\."${name}"\\s+ENABLE ROW LEVEL SECURITY`
      )
    );

    assert.match(
      sql,
      new RegExp(
        `ALTER TABLE public\\."${name}"\\s+FORCE ROW LEVEL SECURITY`
      )
    );
  });

  test(`${name} has no public grants`, () => {
    assert.match(
      sql,
      new RegExp(
        `REVOKE ALL ON public\\."${name}" FROM PUBLIC`
      )
    );
  });
}

test("amounts use BIGINT", () => {
  assert.doesNotMatch(sql, /\bFLOAT\b|\bDOUBLE\b/i);
  assert.match(sql, /"amount" BIGINT NOT NULL/);
});

test("transaction provider references are unique", () => {
  assert.match(sql, /MPVerified_provider_transaction_unique/);
});

test("payment intents use idempotency keys", () => {
  assert.match(sql, /MPIntent_tenant_idempotency_key/);
});

test("settlements preserve tenant ownership", () => {
  assert.match(sql, /MPSettlementItem_settlement_fkey/);
  assert.match(sql, /MPSettlementItem_transaction_fkey/);
});

test("no existing financial tables are modified", () => {
  assert.doesNotMatch(
    sql,
    /ALTER TABLE public\."(?:Payment|PaymentAttempt|SalePayment|SaleRefund|MarketplaceLedgerEvent|MarketplaceLedgerEntry|MarketplaceCommissionPolicy)"/
  );
});

test("no financial operation is enabled", () => {
  assert.doesNotMatch(
    sql,
    /GRANT\s+(?:INSERT|UPDATE|DELETE|ALL)\s+ON/i
  );
});
