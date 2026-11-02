"use strict";

const { randomUUID } = require("node:crypto");
const { inspectMarketplaceOrderPaymentIntent } = require("./marketplaceOrderPaymentIntentInspection");

function deny() {
  const e = new Error("BE05_PROTECTED_CREATE_DENIED");
  e.code = "BE05_PROTECTED_CREATE_DENIED";
  throw e;
}

/**
 * Restricted, unmounted backend-local payment intent creation boundary.
 * Caller must supply an already-open transaction using the dedicated database
 * role with EXECUTE (not INSERT) privilege on the protected SQL function.
 * Does not create a connection, perform checkout, or authorize a payment.
 * The caller must never expose this function to an HTTP route before its
 * operational and concurrent-revocation release gates have been approved.
 */
async function createProtectedMarketplacePaymentIntent({tx, owner, sessionToken, body} = {}) {
  if (!tx || typeof tx.$queryRaw !== "function" || !tx.marketplaceRequest ||
      !tx.marketplaceRequestItem || typeof sessionToken !== "string") deny();

  // Validate and recheck session/role/tenant under row locks first. Any failure
  // prevents protected SQL execution. All operations use the SAME transaction.
  const preview = await inspectMarketplaceOrderPaymentIntent({tx, owner, sessionToken, body});
  if (!preview || preview.financialOperationsEnabled !== false ||
      preview.paymentIntentCreationAuthorized !== false ||
      preview.providerCheckoutAuthorized !== false ||
      preview.ledgerPostingAuthorized !== false) deny();

  const amount = BigInt(preview.amount);
  if (amount <= 0n) deny();
  const intentId = randomUUID(); // Never accept ID from caller

  let rows;
  try {
    rows = await tx.$queryRaw`
      SELECT * FROM public."marketplaceCreateOrReusePaymentIntentDraft"(
        ${intentId}::text,
        ${preview.tenantId}::text,
        ${preview.requestId}::text,
        ${preview.idempotencyKey}::text,
        ${preview.countryCode}::text,
        ${preview.currency}::text,
        ${amount}::bigint
      )
    `;
  } catch {
    deny(); // Includes insufficient privilege, missing SQL function and conflicts
  }
  if (!Array.isArray(rows) || rows.length !== 1 ||
      typeof rows[0]?.intentId !== "string" ||
      !/^[A-Za-z0-9_-]{1,160}$/.test(rows[0].intentId) ||
      typeof rows[0].created !== "boolean" ||
      (rows[0].created && rows[0].intentId !== intentId)) deny();

  return Object.freeze({
    intentId: rows[0].intentId,
    outcome: rows[0].created ? "CREATED" : "REUSED",
    tenantId: preview.tenantId,
    requestId: preview.requestId,
    currency: preview.currency,
    amount: preview.amount,
    paymentVerified: false,
    providerCheckoutAuthorized: false,
    financialPostingAuthorized: false,
    financialOperationsEnabled: false,
  });
}

module.exports = Object.freeze({createProtectedMarketplacePaymentIntent});
