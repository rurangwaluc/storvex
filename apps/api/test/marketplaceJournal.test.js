"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  buildMarketplaceJournal,
} = require("../src/modules/marketplace/marketplaceJournal");

function journal(overrides = {}) {
  return buildMarketplaceJournal({
    countryCode: "RW",
    currency: "RWF",
    eventReference: "TEST_EVENT_001",
    eventType: "TEST_BALANCED_EVENT",
    entries: [
      {
        accountCode: "TEST_DEBIT_ACCOUNT",
        side: "DEBIT",
        amount: "10000",
      },
      {
        accountCode: "TEST_CREDIT_ACCOUNT",
        side: "CREDIT",
        amount: "10000",
      },
    ],
    ...overrides,
  });
}

test("accepts an exact balanced RWF journal", () => {
  const result = journal();

  assert.equal(result.totalDebits, "10000");
  assert.equal(result.totalCredits, "10000");
  assert.equal(result.currency, "RWF");
  assert.equal(result.entries.length, 2);
});

test("rejects unbalanced journal entries", () => {
  assert.throws(
    () => journal({
      entries: [
        {
          accountCode: "A",
          side: "DEBIT",
          amount: "10000",
        },
        {
          accountCode: "B",
          side: "CREDIT",
          amount: "9999",
        },
      ],
    }),
    /MARKETPLACE_JOURNAL_UNBALANCED/
  );
});

test("supports multiple balanced journal lines", () => {
  const result = journal({
    entries: [
      { accountCode: "A", side: "DEBIT", amount: "12000" },
      { accountCode: "B", side: "CREDIT", amount: "11500" },
      { accountCode: "C", side: "CREDIT", amount: "500" },
    ],
  });

  assert.equal(result.totalCredits, "12000");
  assert.equal(result.entries.length, 3);
});

test("rejects invalid journal references", () => {
  assert.throws(
    () => journal({ eventReference: "" }),
    /MARKETPLACE_JOURNAL_REFERENCE_INVALID/
  );
});

test("rejects missing event types", () => {
  assert.throws(
    () => journal({ eventType: undefined }),
    /MARKETPLACE_JOURNAL_TYPE_INVALID/
  );
});

test("rejects zero and fractional entries", () => {
  for (const amount of ["0", "1.5", "-10"]) {
    assert.throws(
      () => journal({
        entries: [
          { accountCode: "A", side: "DEBIT", amount },
          { accountCode: "B", side: "CREDIT", amount: "10" },
        ],
      }),
      /MARKETPLACE_MONEY_AMOUNT_INVALID/
    );
  }
});

test("rejects unknown debit or credit direction", () => {
  assert.throws(
    () => journal({
      entries: [
        { accountCode: "A", side: "IN", amount: "100" },
        { accountCode: "B", side: "CREDIT", amount: "100" },
      ],
    }),
    /MARKETPLACE_JOURNAL_SIDE_INVALID/
  );
});

test("rejects unsupported African markets", () => {
  assert.throws(
    () => journal({
      countryCode: "KE",
      currency: "KES",
    }),
    /MARKETPLACE_MONEY_MARKET_UNSUPPORTED/
  );
});

test("rejects missing account identifiers", () => {
  assert.throws(
    () => journal({
      entries: [
        { side: "DEBIT", amount: "100" },
        { accountCode: "B", side: "CREDIT", amount: "100" },
      ],
    }),
    /MARKETPLACE_JOURNAL_ACCOUNT_INVALID/
  );
});

test("rejects journals without sufficient lines", () => {
  assert.throws(
    () => journal({ entries: [] }),
    /MARKETPLACE_JOURNAL_ENTRIES_INVALID/
  );
});

test("preserves amounts beyond JavaScript safe integers", () => {
  const amount = "90071992547409931234567890";

  const result = journal({
    entries: [
      { accountCode: "A", side: "DEBIT", amount },
      { accountCode: "B", side: "CREDIT", amount },
    ],
  });

  assert.equal(result.totalDebits, amount);
  assert.equal(result.totalCredits, amount);
});

test("returns immutable journal snapshots", () => {
  const result = journal();

  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.entries));
  assert.ok(Object.isFrozen(result.entries[0]));
});

test("does not infer any financial account ownership", () => {
  const result = journal();

  assert.equal(
    Object.hasOwn(result, "sellerPayable"),
    false
  );
  assert.equal(
    Object.hasOwn(result, "platformRevenue"),
    false
  );
});
