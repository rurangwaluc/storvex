"use strict";

const { buyerPaymentStatus } = require("./marketplaceBuyerPaymentStatus");

// Read-only and deliberately disabled until financial database/role acceptance.
// Enabling this flag cannot authorize payment processing, posting, or payouts.
const FLAG = "MARKETPLACE_VERIFIED_PAYMENT_STATUS_READ_ENABLED";
const fallback = () => buyerPaymentStatus(null);

function validAmount(value) {
  return typeof value === "bigint" && value > 0n;
}

function safeCurrency(value) {
  return typeof value === "string" && /^[A-Z]{3}$/.test(value);
}

async function readBuyerVerifiedPaymentStatus(request, {
  db,
  enabled = process.env[FLAG] === "true",
} = {}) {
  if (!enabled || !request || typeof request !== "object" ||
      typeof request.id !== "string" || !request.id ||
      typeof request.tenantId !== "string" || !request.tenantId ||
      !safeCurrency(request.currency) ||
      !db?.marketplacePaymentIntent?.findMany ||
      !db?.marketplaceVerifiedTransaction?.findMany ||
      !db?.marketplacePaymentAttempt?.findFirst ||
      !db?.marketplaceRefund?.findFirst) {
    return fallback();
  }

  // The caller must pass the server-fetched order after a validated tracking
  // token lookup. No browser-supplied tenant, order, amount, or transaction IDs.
  try {
    const scope = { tenantId: request.tenantId };
    const intents = await db.marketplacePaymentIntent.findMany({
      where: { ...scope, requestId: request.id },
      select: { id: true, tenantId: true, requestId: true,
        amount: true, currency: true, status: true },
      take: 2,
    });
    if (!Array.isArray(intents) || intents.length !== 1) return fallback();
    const intent = intents[0];
    if (intent.tenantId !== request.tenantId ||
        intent.requestId !== request.id ||
        !validAmount(intent.amount) ||
        intent.currency !== request.currency) return fallback();

    // Do not interpret local order completion, a browser redirect, or
    // seller-collected funds as independently verified online payment.
    const matches = await db.marketplaceVerifiedTransaction.findMany({
      where: { ...scope, intentId: intent.id },
      select: { id: true, tenantId: true, intentId: true,
        attemptId: true, amount: true, currency: true,
        verifiedAt: true },
      take: 2,
    });
    if (!Array.isArray(matches) || matches.length > 1) return fallback();

    if (matches.length === 1) {
      const tx = matches[0];
      if (intent.status !== "PAID" ||
          tx.tenantId !== scope.tenantId || tx.intentId !== intent.id ||
          !validAmount(tx.amount) || tx.amount !== intent.amount ||
          tx.currency !== request.currency || !tx.verifiedAt ||
          typeof tx.attemptId !== "string" || !tx.attemptId) return fallback();
      const attempt = await db.marketplacePaymentAttempt.findFirst({
        where: { ...scope, id: tx.attemptId, intentId: intent.id,
          status: "VERIFIED", amount: intent.amount,
          currency: request.currency },
        select: { id: true, verifiedAt: true },
      });
      if (!attempt?.id || !attempt.verifiedAt) return fallback();
      // Refunded / disputed payments need separate WEB-04 presentation.
      const refund = await db.marketplaceRefund.findFirst({
        where: { ...scope, transactionId: tx.id },
        select: { id: true },
      });
      if (refund) return fallback();
      return buyerPaymentStatus({
        source: "INDEPENDENTLY_VERIFIED_BACKEND",
        tenantAuthorized: true, requestAuthorized: true,
        verifiedTransaction: true, status: "SUCCESS",
      });
    }

    const mapped = ({
      CREATED: "PENDING", PROCESSING: "PENDING",
      FAILED: "FAILED", CANCELLED: "CANCELLED",
      EXPIRED: "FAILED",
    })[intent.status];
    if (!mapped) return fallback();
    return buyerPaymentStatus({
      source: "INDEPENDENTLY_VERIFIED_BACKEND",
      tenantAuthorized: true, requestAuthorized: true,
      status: mapped, verifiedTransaction: false,
    });
  } catch {
    // Includes missing table (P2021), DB permission refusal, or timeouts.
    // Never reveal financial schema, provider IDs, or internal errors publicly.
    return fallback();
  }
}

module.exports = Object.freeze({ readBuyerVerifiedPaymentStatus });
