"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../");

const schema = fs.readFileSync(
  path.join(root, "prisma/schema.prisma"), "utf8"
);

const sql = fs.readFileSync(
  path.join(
    root,
    "prisma/migrations/20261030180000_marketplace_financial_lifecycle/migration.sql"
  ),
  "utf8"
);

test("settlement has tenant-scoped idempotency", () => {
  assert.match(schema, /MPSettlement_tenant_idempotency_key/);
  assert.match(sql, /MPSettlement_tenant_idempotency_key/);
});

test("provider transfer identity is unique", () => {
  assert.match(sql, /MPSettlement_provider_transfer_unique/);
});

test("settlement financial identity is immutable", () => {
  assert.match(sql, /Settlement identity is immutable/);
});

test("terminal settlement states cannot reopen", () => {
  assert.match(sql, /Terminal settlement cannot reopen/);
});

test("settlement state transitions are restricted", () => {
  assert.match(sql, /Settlement transition denied/);
});

test("reconciliation identity cannot be rewritten", () => {
  assert.match(sql, /Reconciliation identity is immutable/);
});

test("final reconciliation cannot change", () => {
  assert.match(sql, /Final reconciliation cannot change/);
});

test("financial write privileges remain disabled", () => {
  assert.doesNotMatch(
    sql,
    /GRANT\\s+(INSERT|UPDATE|DELETE)\\s+ON/i
  );
});
