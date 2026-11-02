"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const sql = fs.readFileSync(
  path.join(
    __dirname,
    "../src/modules/marketplace",
    "marketplaceLedgerProtectedOwnershipDraft.sql"
  ),
  "utf8"
);

test("both ledger tables have protected ownership", () => {
  for (const name of [
    "MarketplaceLedgerEvent",
    "MarketplaceLedgerEntry",
  ]) {
    assert.ok(sql.includes(
      `ALTER TABLE public."${name}"\n` +
      "  OWNER TO storvex_marketplace_ledger_owner"
    ));
  }
});

test("both guard functions have protected ownership", () => {
  for (const name of [
    "marketplaceLedgerEventGuard",
    "marketplaceLedgerEntryGuard",
  ]) {
    assert.ok(sql.includes(
      `ALTER FUNCTION public."${name}"()\n` +
      "  OWNER TO storvex_marketplace_ledger_owner"
    ));
  }
});

test("both ledger tables use forced RLS", () => {
  assert.equal(
    (sql.match(/FORCE ROW LEVEL SECURITY/g) || []).length,
    2
  );
});

test("only the protected owner receives a ledger policy", () => {
  assert.equal(
    (sql.match(
      /FOR ALL TO storvex_marketplace_ledger_owner/g
    ) || []).length,
    2
  );

  assert.doesNotMatch(sql, /current_setting\s*\(/);
});

test("public execution on guard functions is revoked", () => {
  for (const name of [
    "marketplaceLedgerEventGuard",
    "marketplaceLedgerEntryGuard",
  ]) {
    assert.ok(sql.includes(
      `public."${name}"()\n  FROM PUBLIC`
    ));
  }
});

test("no application or payment role receives privileges", () => {
  assert.doesNotMatch(
    sql,
    /\bGRANT\s+(?:ALL|SELECT|INSERT|UPDATE|DELETE|EXECUTE)\b/i
  );
});

test("specification has no payment or ledger data writes", () => {
  assert.doesNotMatch(
    sql,
    /\b(?:INSERT\s+INTO|UPDATE\s+public\.|DELETE\s+FROM)\b/i
  );
});

test("specification contains no transaction escape", () => {
  assert.doesNotMatch(
    sql,
    /^\s*(?:COMMIT|ROLLBACK|BEGIN)\s*;/gim
  );
});
