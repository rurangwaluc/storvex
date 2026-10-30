"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  postMarketplaceLedgerJournal,
} = require(
  "../src/modules/marketplace/marketplaceLedgerPosting"
);

function denied(input) {
  return assert.rejects(
    postMarketplaceLedgerJournal(input),
    error =>
      error?.code === "MARKETPLACE_LEDGER_POSTING_DISABLED"
  );
}

test("legacy posting is disabled by default", async () => {
  await denied();
});

test("enabled true cannot activate legacy posting", async () => {
  await denied({
    enabled: true,
  });
});

test("environment flags cannot activate posting", async () => {
  const previous = process.env.MARKETPLACE_LEDGER_POSTING_ENABLED;

  try {
    process.env.MARKETPLACE_LEDGER_POSTING_ENABLED = "true";
    await denied({ enabled: true });
  } finally {
    if (previous === undefined) {
      delete process.env.MARKETPLACE_LEDGER_POSTING_ENABLED;
    } else {
      process.env.MARKETPLACE_LEDGER_POSTING_ENABLED = previous;
    }
  }
});

test("fake authorization evidence cannot activate posting", async () => {
  await denied({
    enabled: true,
    postingAuthorized: true,
    externalSettlementVerified: true,
    commissionPolicyApproved: true,
  });
});

test("disabled posting never touches transaction methods", async () => {
  let calls = 0;

  const tx = new Proxy({}, {
    get() {
      calls += 1;
      throw new Error("DATABASE_ACCESS_FORBIDDEN");
    },
  });

  await denied({
    tx,
    enabled: true,
    tenantId: "seller-a",
    requestId: "order-1",
  });

  assert.equal(calls, 0);
});

test("disabled posting does not call a supplied transaction", async () => {
  const tx = {
    marketplaceLedgerEvent: {
      create() {
        throw new Error("UNEXPECTED_EVENT_WRITE");
      },
      update() {
        throw new Error("UNEXPECTED_POSTING_WRITE");
      },
    },
    marketplaceLedgerEntry: {
      create() {
        throw new Error("UNEXPECTED_ENTRY_WRITE");
      },
    },
  };

  await denied({
    enabled: true,
    tx,
  });
});
