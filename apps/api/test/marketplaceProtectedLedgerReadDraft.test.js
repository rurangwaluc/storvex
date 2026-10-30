"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  readProtectedLedgerDraft,
} = require("../src/modules/marketplace/marketplaceProtectedLedgerReadDraft");

const sql = fs.readFileSync(
  path.join(
    __dirname,
    "../src/modules/marketplace/marketplaceProtectedLedgerReadDraft.sql"
  ),
  "utf8"
);

const TOKEN = "a".repeat(64);

function fixture(rows) {
  let calls = 0;

  const tx = {
    async $queryRaw(strings, ...values) {
      calls++;
      assert.equal(values[0], TOKEN);
      assert.equal(values[1], "tenant-a");
      assert.equal(values[2], "request-a");
      assert.match(strings.join(""), /marketplaceProtectedLedgerReadDraft/);
      return rows;
    },
  };

  return {
    input: {
      tx,
      sessionToken: TOKEN,
      tenantId: "tenant-a",
      requestId: "request-a",
    },
    calls: () => calls,
  };
}

const validRow = () => ({
  eventId: "event-a",
  eventReference: "reference-a",
  eventType: "SALE",
  postedAt: new Date("2026-10-30T12:00:00Z"),
  entryId: "entry-a",
  accountCode: "SELLER_PAYABLE",
  side: "CREDIT",
  amount: 1000n,
});

test("function binds real authentication and financial tables", () => {
  for (const table of [
    "StorvexAccount",
    "StorvexAccountSession",
    "StorvexBusinessMembership",
    "Tenant",
    "MarketplaceLedgerEvent",
    "MarketplaceLedgerEntry",
    "MarketplaceRequest",
  ]) {
    assert.ok(sql.includes(`"${table}"`), table);
  }
});

test("function checks session, Owner, tenant and posted evidence", () => {
  for (const fragment of [
    "SECURITY DEFINER",
    "SET search_path = pg_catalog",
    's."isRevoked" = false',
    's."expiresAt" > clock_timestamp()',
    "m.role::text = 'OWNER'",
    "m.status::text = 'ACTIVE'",
    "t.status::text = 'ACTIVE'",
    "e.status = 'POSTED'",
    'e."tenantId" = p_tenant_id',
    'e."requestId" = p_request_id',
  ]) {
    assert.ok(sql.includes(fragment), fragment);
  }
});

test("source grants no privileges or financial writes", () => {
  const statements = sql.split("\n")
    .map(line => line.trim())
    .filter(line => line && !line.startsWith("--"))
    .join("\n");

  assert.doesNotMatch(
    statements,
    /\b(GRANT|INSERT|UPDATE|DELETE|TRUNCATE|ALTER\s+OWNER)\b/i
  );
});

test("valid-looking evidence remains review-only", async () => {
  const f = fixture([validRow()]);
  const result = await readProtectedLedgerDraft(f.input);

  assert.equal(f.calls(), 1);
  assert.equal(result.protectedFunctionCalled, true);
  assert.equal(result.returnedEntryCount, 1);
  assert.equal(result.authoritativeEvidenceVerified, false);
  assert.equal(result.financialOperationsEnabled, false);
  assert.equal(result.payoutAllowed, false);
  assert.equal(Object.isFrozen(result), true);
});

test("invalid session token prevents a query", async () => {
  const f = fixture([validRow()]);
  f.input.sessionToken = "invalid";

  await assert.rejects(
    readProtectedLedgerDraft(f.input),
    /MARKETPLACE_PROTECTED_LEDGER_READ_DENIED/
  );

  assert.equal(f.calls(), 0);
});

test("missing rows fail closed", async () => {
  const f = fixture([]);

  await assert.rejects(
    readProtectedLedgerDraft(f.input),
    /MARKETPLACE_PROTECTED_LEDGER_READ_DENIED/
  );
});

test("floating point amounts are rejected", async () => {
  const row = validRow();
  row.amount = 1000.5;

  const f = fixture([row]);

  await assert.rejects(
    readProtectedLedgerDraft(f.input),
    /MARKETPLACE_PROTECTED_LEDGER_READ_DENIED/
  );
});

test("duplicate entry evidence is rejected", async () => {
  const row = validRow();
  const f = fixture([row, { ...row }]);

  await assert.rejects(
    readProtectedLedgerDraft(f.input),
    /MARKETPLACE_PROTECTED_LEDGER_READ_DENIED/
  );
});
