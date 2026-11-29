"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const sql = fs.readFileSync(
  "apps/api/src/modules/marketplace/marketplaceFinancialIntegrityDraft.sql",
  "utf8"
);

test("one transaction cannot enter multiple settlements", () => {
  assert.match(
    sql,
    /CREATE UNIQUE INDEX "MPSettlementItem_transaction_once"[\s\S]*?\("transactionId"\)/
  );
});

test("refund checks serialize against verified transaction", () => {
  assert.match(sql, /CREATE FUNCTION public\."mpRefundCapGuard"/);
  assert.match(sql, /FOR UPDATE/);
  assert.match(sql, /reserved_amount > verified_amount/);
});

test("pending refunds reserve money", () => {
  assert.match(sql, /'REQUESTED', 'PROCESSING', 'SUCCEEDED'/);
});

test("refund identity and amount are immutable", () => {
  assert.match(sql, /Refund financial identity is immutable/);
});

test("refund deletions are prohibited", () => {
  assert.match(sql, /Refund records cannot be deleted/);
});

test("settlement items are immutable", () => {
  assert.match(sql, /Settlement item is immutable/);
});

test("settlement cannot exceed verified amount", () => {
  assert.match(sql, /NEW\."amount" > verified_amount/);
});

test("verified transactions cannot be rewritten", () => {
  assert.match(sql, /Verified transaction is immutable/);
});

test("guard functions have public execution revoked", () => {
  for (const name of [
    "mpRefundCapGuard",
    "mpSettlementItemGuard",
    "mpVerifiedTransactionGuard",
  ]) {
    assert.match(
      sql,
      new RegExp(
        `REVOKE ALL ON FUNCTION public\\."${name}"\\(\\) FROM PUBLIC`
      )
    );
  }
});

test("no application privileges are granted", () => {
  assert.doesNotMatch(
    sql,
    /^\s*GRANT\s+/im
  );
});
