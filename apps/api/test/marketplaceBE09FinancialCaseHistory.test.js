"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const sql = fs.readFileSync(
  path.resolve(
    __dirname,
    "../src/modules/marketplace/marketplaceBE09FinancialCaseHistory.sql"
  ),
  "utf8"
);

test("case ownership derives from tenant-bound transaction", () => {
  assert.match(
    sql,
    /FOREIGN KEY \("transactionId","tenantId"\)/
  );
  assert.match(sql, /FOR UPDATE/);
});

test("case references enforce idempotency", () => {
  assert.match(
    sql,
    /UNIQUE \("tenantId","caseReference"\)/
  );
  assert.match(sql, /BE09_CASE_REFERENCE_CONFLICT/);
});

test("financial case history is append-only", () => {
  assert.match(sql, /BE09_case_immutable/);
  assert.match(sql, /BE09_case_event_immutable/);
  assert.match(sql, /BE09_FINANCIAL_HISTORY_IMMUTABLE/);
});

test("no case is automatically provider verified", () => {
  assert.match(sql, /'providerEvidenceVerified',false/);
  assert.match(sql, /'accountingPosted',false/);
});

test("case tables enforce forced row-level security", () => {
  assert.equal(
    (sql.match(/FORCE ROW LEVEL SECURITY/g) || []).length,
    2
  );
});

test("no public financial execution permission", () => {
  assert.match(sql, /SECURITY INVOKER/);
  assert.doesNotMatch(sql, /^\s*GRANT\s+/gim);
  assert.doesNotMatch(sql, /SECURITY DEFINER/);
});
