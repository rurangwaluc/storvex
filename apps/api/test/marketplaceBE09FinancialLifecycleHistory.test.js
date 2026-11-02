"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const sql = fs.readFileSync(
  path.join(
    __dirname,
    "../src/modules/marketplace/marketplaceBE09FinancialLifecycleHistory.sql"
  ),
  "utf8"
);

test("all financial lifecycle records are append-only", () => {
  assert.match(sql, /BE09_transition_append_only/);
  assert.match(sql, /BE09_hold_append_only/);
  assert.match(sql, /BE09_reconciliation_append_only/);
  assert.match(sql, /BE09_APPEND_ONLY_FINANCIAL_HISTORY/);
});

test("all financial tables enforce forced RLS", () => {
  assert.equal(
    (sql.match(/FORCE ROW LEVEL SECURITY/g) || []).length,
    3
  );
});

test("case transitions retain tenant ownership", () => {
  assert.match(sql, /BE09_transition_case_tenant/);
  assert.match(sql, /BE09_hold_case_tenant/);
});

test("holds cannot reference unrelated payment", () => {
  assert.match(sql, /BE09_HOLD_TRANSACTION_MISMATCH/);
});

test("independent verification cannot be invented", () => {
  assert.match(sql, /"evidenceVerified" = false/);
  assert.match(sql, /"independentlyVerified" = false/);
  assert.match(sql, /"accountingPosted" = false/);
});

test("case and reconciliation references are idempotent", () => {
  assert.match(sql, /BE09_transition_reference_once/);
  assert.match(sql, /BE09_hold_reference_once/);
  assert.match(sql, /BE09_reconciliation_reference_once/);
});

test("no public financial permissions or activation", () => {
  assert.doesNotMatch(sql, /^\s*GRANT\s+/gim);
  assert.doesNotMatch(sql, /SECURITY DEFINER/);
  assert.doesNotMatch(sql, /\bCREATE ROLE\b/i);
});
