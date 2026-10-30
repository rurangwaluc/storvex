"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const sql = fs.readFileSync(
  path.join(
    __dirname,
    "../prisma/migrations",
    "20261028150000_marketplace_financial_ledger",
    "migration.sql"
  ),
  "utf8"
);

test("ledger tables and exact BIGINT amounts exist", () => {
  assert.match(sql, /CREATE TABLE "MarketplaceLedgerEvent"/);
  assert.match(sql, /CREATE TABLE "MarketplaceLedgerEntry"/);
  assert.match(sql, /"amount" BIGINT NOT NULL/);
});

test("duplicate event references are constrained per tenant", () => {
  assert.match(
    sql,
    /CREATE UNIQUE INDEX "MarketplaceLedgerEvent_tenantId_eventReference_key"/
  );
});

test("event and entry relationships include tenant identity", () => {
  assert.match(
    sql,
    /FOREIGN KEY \("requestId", "tenantId"\) REFERENCES "MarketplaceRequest"\("id", "tenantId"\)/
  );
  assert.match(
    sql,
    /FOREIGN KEY \("eventId", "tenantId"\) REFERENCES "MarketplaceLedgerEvent"\("id", "tenantId"\)/
  );
});

test("event lifecycle requires valid draft or posted state", () => {
  assert.match(sql, /MarketplaceLedgerEvent_status_check/);
  assert.match(sql, /MarketplaceLedgerEvent_postedAt_check/);
  assert.match(sql, /DEFAULT 'DRAFT'/);
});

test("only approved initial currency combination is allowed", () => {
  assert.match(sql, /"countryCode" = 'RW' AND "currency" = 'RWF'/);
});

test("journal entry amounts and directions are constrained", () => {
  assert.match(sql, /CHECK \("amount" > 0\)/);
  assert.match(sql, /"side" IN \('DEBIT', 'CREDIT'\)/);
});

test("RLS is enabled on both ledger tables", () => {
  assert.match(
    sql,
    /ALTER TABLE public\."MarketplaceLedgerEvent"\s+ENABLE ROW LEVEL SECURITY/
  );
  assert.match(
    sql,
    /ALTER TABLE public\."MarketplaceLedgerEntry"\s+ENABLE ROW LEVEL SECURITY/
  );
});

test("ledger access is denied by default", () => {
  for (const table of [
    "MarketplaceLedgerEvent",
    "MarketplaceLedgerEntry",
  ]) {
    assert.ok(
      sql.includes(
        `REVOKE ALL ON public."${table}" FROM PUBLIC`
      )
    );

    assert.ok(
      sql.includes(
        `ALTER TABLE public."${table}"\n  FORCE ROW LEVEL SECURITY`
      )
    );

    assert.ok(
      sql.includes(
        `CREATE POLICY "${table}_default_deny"`
      )
    );
  }

  assert.equal(
    (sql.match(/AS RESTRICTIVE/g) || []).length,
    2
  );

  assert.equal(
    (sql.match(/USING \(false\)/g) || []).length,
    2
  );

  assert.equal(
    (sql.match(/WITH CHECK \(false\)/g) || []).length,
    2
  );

  assert.doesNotMatch(
    sql,
    /current_setting\('app\.tenant_id'/
  );
});

test("posting requires balanced debit and credit totals", () => {
  assert.match(sql, /debit_count < 1/);
  assert.match(sql, /credit_count < 1/);
  assert.match(sql, /debit_total <> credit_total/);
});

test("posted events reject changes and deletion", () => {
  assert.match(sql, /IF TG_OP = 'DELETE' THEN/);
  assert.match(sql, /IF OLD\."status" = 'POSTED' THEN/);
  assert.match(
    sql,
    /Posted marketplace ledger event is immutable/
  );
});

test("entry mutations lock parent event before changing lines", () => {
  assert.match(
    sql,
    /FROM public\."MarketplaceLedgerEvent"[\s\S]*?FOR UPDATE;/
  );
  assert.match(sql, /parent_status <> 'DRAFT'/);
});

test("database triggers are installed on both tables", () => {
  assert.match(
    sql,
    /BEFORE INSERT OR UPDATE OR DELETE\s+ON public\."MarketplaceLedgerEvent"/
  );
  assert.match(
    sql,
    /BEFORE INSERT OR UPDATE OR DELETE\s+ON public\."MarketplaceLedgerEntry"/
  );
});

test("migration contains no destructive schema commands", () => {
  assert.doesNotMatch(
    sql,
    /\b(?:DROP TABLE|TRUNCATE TABLE|DROP COLUMN)\b/i
  );
});
