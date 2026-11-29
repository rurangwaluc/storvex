"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { PrismaClient } = require("@prisma/client");

/*
 * STORVEX Marketplace ledger integration tests.
 *
 * DO NOT run until:
 * 1. The migration is applied to the isolated test DB.
 * 2. A dedicated non-bypassing RLS test role is configured.
 * 3. The application has confirmed the local test tenant setup.
 *
 * This suite performs metadata queries only.
 * Financial posting behavior tests will be added separately.
 */

function requireSafeDatabase() {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("STOP: NODE_ENV must be test.");
  }

  if (
    process.env.MARKETPLACE_LEDGER_TEST_ENABLED !== "true"
  ) {
    throw new Error(
      "STOP: Marketplace ledger integration tests not enabled."
    );
  }

  if (
    process.env.FLUTTERWAVE_LIVE_ENABLED !== "false"
  ) {
    throw new Error("STOP: Live Flutterwave must be disabled.");
  }

  const raw = process.env.MARKETPLACE_LEDGER_TEST_DATABASE_URL;

  if (
    !raw ||
    raw !== process.env.DATABASE_URL
  ) {
    throw new Error(
      "STOP: Test database URLs must match."
    );
  }

  const url = new URL(raw);

  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !["127.0.0.1", "localhost"].includes(url.hostname) ||
    url.port !== "5432" ||
    url.pathname !== "/storvex_payment_test"
  ) {
    throw new Error(
      "STOP: Only the isolated local PostgreSQL test database is allowed."
    );
  }

  return raw;
}

const databaseUrl = requireSafeDatabase();

const prisma = new PrismaClient({
  datasources: {
    db: {
      url: databaseUrl,
    },
  },
});

test.after(async () => {
  await prisma.$disconnect();
});

test(
  "Marketplace ledger tables exist in PostgreSQL",
  async () => {
    const rows = await prisma.$queryRaw`
      SELECT
        to_regclass('public."MarketplaceLedgerEvent"')
          IS NOT NULL AS event_exists,
        to_regclass('public."MarketplaceLedgerEntry"')
          IS NOT NULL AS entry_exists
    `;

    assert.equal(rows[0]?.event_exists, true);
    assert.equal(rows[0]?.entry_exists, true);
  }
);

test(
  "Marketplace ledger RLS is active for the test role",
  async () => {
    const rows = await prisma.$queryRaw`
      SELECT
        current_user AS role_name,
        row_security_active(
          'public."MarketplaceLedgerEvent"'::regclass
        ) AS event_rls,
        row_security_active(
          'public."MarketplaceLedgerEntry"'::regclass
        ) AS entry_rls
    `;

    assert.equal(
      rows[0]?.role_name,
      "storvex_rls_test"
    );

    assert.equal(rows[0]?.event_rls, true);
    assert.equal(rows[0]?.entry_rls, true);
  }
);

test(
  "Marketplace ledger has tenant-specific uniqueness",
  async () => {
    const rows = await prisma.$queryRaw`
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND tablename = 'MarketplaceLedgerEvent'
    `;

    const names = rows.map((row) => row.indexname);

    assert.ok(
      names.includes(
        "MarketplaceLedgerEvent_tenantId_eventReference_key"
      )
    );
  }
);

test(
  "Marketplace ledger posting guards are installed and enabled",
  async () => {
    const rows = await prisma.$queryRaw`
      SELECT
        c.relname AS table_name,
        t.tgname AS trigger_name,
        t.tgenabled AS trigger_enabled
      FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname IN (
          'MarketplaceLedgerEvent',
          'MarketplaceLedgerEntry'
        )
        AND NOT t.tgisinternal
    `;

    const enabled = rows.filter(
      (row) =>
        row.trigger_enabled === "O" ||
        row.trigger_enabled === "A"
    );

    assert.ok(
      enabled.some(
        (row) =>
          row.trigger_name ===
          "marketplaceLedgerEventGuardTrigger"
      )
    );

    assert.ok(
      enabled.some(
        (row) =>
          row.trigger_name ===
          "marketplaceLedgerEntryGuardTrigger"
      )
    );
  }
);

test(
  "Marketplace ledger constraints exist in PostgreSQL",
  async () => {
    const rows = await prisma.$queryRaw`
      SELECT conname
      FROM pg_constraint
      WHERE conrelid IN (
        'public."MarketplaceLedgerEvent"'::regclass,
        'public."MarketplaceLedgerEntry"'::regclass
      )
    `;

    const names = new Set(
      rows.map((row) => row.conname)
    );

    const required = [
      "MarketplaceLedgerEvent_status_check",
      "MarketplaceLedgerEvent_postedAt_check",
      "MarketplaceLedgerEvent_RW_currency_check",
      "MarketplaceLedgerEntry_amount_positive",
      "MarketplaceLedgerEntry_side_check",
      "MarketplaceLedgerEvent_requestId_tenantId_fkey",
      "MarketplaceLedgerEntry_eventId_tenantId_fkey",
    ];

    for (const name of required) {
      assert.ok(
        names.has(name),
        `Missing PostgreSQL constraint: ${name}`
      );
    }
  }
);
