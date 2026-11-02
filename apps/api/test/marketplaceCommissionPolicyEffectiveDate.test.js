"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const sql = fs.readFileSync(
  path.join(
    __dirname,
    "../prisma/migrations",
    "20261029143000_marketplace_commission_policy",
    "migration.sql"
  ),
  "utf8"
);

test("approved effective dates have database uniqueness", () => {
  assert.match(
    sql,
    /CREATE UNIQUE INDEX\s+"MarketplaceCommissionPolicy_approved_effective_unique"/
  );

  assert.match(
    sql,
    /\("tenantId", "effectiveFrom"\)\s+WHERE "status" = 'APPROVED'/
  );
});

test("policy versions remain unique for each tenant", () => {
  assert.match(
    sql,
    /MarketplaceCommissionPolicy_tenantId_version_key/
  );
});

test("policy approval remains disabled", () => {
  assert.match(
    sql,
    /Commission policy approval is disabled/
  );
});

test("financial table remains protected by forced RLS", () => {
  assert.match(sql, /FORCE ROW LEVEL SECURITY/);
  assert.doesNotMatch(
    sql,
    /^\s*GRANT\s+(?:ALL|INSERT|UPDATE|DELETE)\b/gim
  );
});

test("approved policy uniqueness does not require writes", () => {
  assert.doesNotMatch(
    sql,
    /^\s*(?:UPDATE|DELETE FROM|TRUNCATE)\b/gim
  );
});
