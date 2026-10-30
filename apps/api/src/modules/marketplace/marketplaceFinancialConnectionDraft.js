"use strict";

/*
 * STORVEX Marketplace financial database connection proposal.
 *
 * NOT AN ACTIVE DATABASE CONNECTION.
 *
 * Existing Prisma clients, DATABASE_URL, subscription billing,
 * Flutterwave checkout, renewals, and webhooks are untouched.
 *
 * This foundation does not instantiate Prisma, connect,
 * execute SQL, expose credentials, or authorize payments.
 *
 * Future implementation requires separately approved:
 * - restricted database credentials and role verification;
 * - protected ownership of financial tables;
 * - verified account and tenant authorization;
 * - atomic financial operation and immutable audit;
 * - regression and concurrency integration tests.
 */

const STATUS = Object.freeze({
  reviewOnly: true,
  connectionEnabled: false,
  financialOperationsEnabled: false,
  settlementChangesEnabled: false,
  splitCheckoutEnabled: false,
  payoutEnabled: false,
  ledgerPostingEnabled: false,
});

function deny() {
  const error = new Error(
    "Marketplace financial database access is disabled"
  );
  error.code = "MARKETPLACE_FINANCIAL_DB_DISABLED";
  throw error;
}

function inspectMarketplaceFinancialConnectionDraft() {
  return STATUS;
}

function createMarketplaceFinancialConnectionDraft() {
  // Fail closed regardless of environment variables or
  // caller-provided options. No Prisma client is constructed.
  return Object.freeze({
    status: STATUS,
    connect: deny,
    transaction: deny,
    execute: deny,
  });
}

module.exports = Object.freeze({
  inspectMarketplaceFinancialConnectionDraft,
  createMarketplaceFinancialConnectionDraft,
});
