"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const sql = fs.readFileSync(
  path.resolve(
    __dirname,
    "../src/modules/marketplace/marketplaceBE09RefundReservation.sql"
  ),
  "utf8"
);

test("verified transaction is locked for refund cap", () => {
  assert.match(sql, /MarketplaceVerifiedTransaction/);
  assert.match(sql, /FOR UPDATE/);
  assert.match(sql, /BE09_REFUND_CAP_EXCEEDED/);
});

test("refund references are tenant scoped and immutable", () => {
  assert.match(sql, /UNIQUE \("tenantId","reference"\)/);
  assert.match(sql, /BE09_REFUND_REFERENCE_CONFLICT/);
  assert.match(sql, /BE09_reservation_immutable/);
});

test("audit is durable and cannot be rewritten", () => {
  assert.match(sql, /MarketplaceBE09AuditEvent/);
  assert.match(sql, /BE09_audit_immutable/);
  assert.match(sql, /BE09_IMMUTABLE_FINANCIAL_HISTORY/);
});

test("financial tables enforce RLS", () => {
  assert.equal(
    (sql.match(/FORCE ROW LEVEL SECURITY/g) || []).length,
    2
  );
});

test("financial execution remains ungranted", () => {
  assert.match(sql, /SECURITY INVOKER/);
  assert.match(sql, /REVOKE ALL ON FUNCTION/);
  assert.doesNotMatch(sql, /^\s*GRANT EXECUTE/gim);
  assert.doesNotMatch(sql, /SECURITY DEFINER/);
});
