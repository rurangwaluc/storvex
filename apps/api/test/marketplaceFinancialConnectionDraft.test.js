"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  inspectMarketplaceFinancialConnectionDraft,
  createMarketplaceFinancialConnectionDraft,
} = require(
  "../src/modules/marketplace/marketplaceFinancialConnectionDraft"
);

test("financial connection is disabled by default", () => {
  const status = inspectMarketplaceFinancialConnectionDraft();

  assert.equal(status.reviewOnly, true);
  assert.equal(status.connectionEnabled, false);
  assert.equal(status.financialOperationsEnabled, false);
  assert.equal(status.settlementChangesEnabled, false);
  assert.equal(status.splitCheckoutEnabled, false);
  assert.equal(status.payoutEnabled, false);
  assert.equal(status.ledgerPostingEnabled, false);
  assert.equal(Object.isFrozen(status), true);
});

test("draft creates no active database client", () => {
  const connection = createMarketplaceFinancialConnectionDraft();

  assert.equal(connection.status.connectionEnabled, false);
  assert.equal(Object.isFrozen(connection), true);
  assert.equal(Object.hasOwn(connection, "$connect"), false);
  assert.equal(Object.hasOwn(connection, "$queryRaw"), false);
  assert.equal(Object.hasOwn(connection, "$transaction"), false);
});

test("all draft database operations fail closed", () => {
  const connection = createMarketplaceFinancialConnectionDraft();

  for (const operation of [
    "connect",
    "transaction",
    "execute",
  ]) {
    assert.throws(
      () => connection[operation](),
      error =>
        error.code === "MARKETPLACE_FINANCIAL_DB_DISABLED"
    );
  }
});

test("caller options cannot activate the draft", () => {
  const connection = createMarketplaceFinancialConnectionDraft({
    enabled: true,
    connectionUrl: "postgresql://unused:unused@127.0.0.1:1/unused",
    financialOperationsEnabled: true,
  });

  assert.equal(connection.status.connectionEnabled, false);
  assert.throws(
    () => connection.connect(),
    error =>
      error.code === "MARKETPLACE_FINANCIAL_DB_DISABLED"
  );
});

test("changing environment flags cannot activate the draft", () => {
  const original = process.env.MARKETPLACE_FINANCIAL_DB_ENABLED;

  try {
    process.env.MARKETPLACE_FINANCIAL_DB_ENABLED = "true";

    const connection =
      createMarketplaceFinancialConnectionDraft();

    assert.equal(connection.status.connectionEnabled, false);
    assert.throws(
      () => connection.transaction(),
      error =>
        error.code === "MARKETPLACE_FINANCIAL_DB_DISABLED"
    );
  } finally {
    if (original === undefined) {
      delete process.env.MARKETPLACE_FINANCIAL_DB_ENABLED;
    } else {
      process.env.MARKETPLACE_FINANCIAL_DB_ENABLED = original;
    }
  }
});

test("draft does not expose database credentials", () => {
  const connection = createMarketplaceFinancialConnectionDraft();

  const serialized = JSON.stringify(connection);

  assert.doesNotMatch(serialized, /postgresql:\/\//i);
  assert.doesNotMatch(serialized, /password/i);
  assert.doesNotMatch(serialized, /connectionUrl/i);
});
