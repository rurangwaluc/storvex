"use strict";

/*
 * Pure payment-intent idempotency decision.
 *
 * No database writes, provider calls, ledger posting
 * or financial activation.
 *
 * The caller must enforce atomicity using a protected
 * database transaction and tenant-scoped unique key.
 */

function deny(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function validText(value) {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value === value.trim()
  );
}

function normalize(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    deny("MARKETPLACE_PAYMENT_IDEMPOTENCY_INPUT_INVALID");
  }

  const {
    tenantId,
    requestId,
    idempotencyKey,
    countryCode,
    currency,
    amount,
  } = input;

  if (
    !validText(tenantId) ||
    !validText(requestId) ||
    !validText(idempotencyKey) ||
    !validText(countryCode) ||
    !validText(currency) ||
    typeof amount !== "bigint" ||
    amount <= 0n
  ) {
    deny("MARKETPLACE_PAYMENT_IDEMPOTENCY_INPUT_INVALID");
  }

  return {
    tenantId,
    requestId,
    idempotencyKey,
    countryCode,
    currency,
    amount,
  };
}

function assessPaymentIntentIdempotency({
  requested,
  existing,
} = {}) {
  const request = normalize(requested);

  if (existing == null) {
    return Object.freeze({
      decision: "CREATE_REQUIRED",
      paymentVerified: false,
      financialPostingAuthorized: false,
    });
  }

  const stored = normalize(existing);

  if (
    request.tenantId !== stored.tenantId ||
    request.requestId !== stored.requestId ||
    request.idempotencyKey !== stored.idempotencyKey ||
    request.countryCode !== stored.countryCode ||
    request.currency !== stored.currency ||
    request.amount !== stored.amount
  ) {
    deny("MARKETPLACE_PAYMENT_IDEMPOTENCY_CONFLICT");
  }

  if (!validText(existing.id)) {
    deny("MARKETPLACE_PAYMENT_IDEMPOTENCY_EXISTING_INVALID");
  }

  return Object.freeze({
    decision: "REUSE_EXISTING",
    intentId: existing.id,
    paymentVerified: false,
    financialPostingAuthorized: false,
  });
}


/*
 * This operation must run inside an already-authorized,
 * tenant-scoped database transaction.
 *
 * A unique constraint on (tenantId, idempotencyKey)
 * remains the final concurrency boundary.
 *
 * Database access must be supplied explicitly.
 * This helper cannot create a connection, start checkout,
 * verify provider settlement or post financial records.
 */
async function resolvePaymentIntentIdempotency({
  tx,
  requested,
} = {}) {
  if (
    !tx ||
    typeof tx.marketplacePaymentIntent?.findUnique !== "function"
  ) {
    deny("MARKETPLACE_PAYMENT_IDEMPOTENCY_TRANSACTION_REQUIRED");
  }

  const normalized = normalize(requested);

  const existing = await tx.marketplacePaymentIntent.findUnique({
    where: {
      tenantId_idempotencyKey: {
        tenantId: normalized.tenantId,
        idempotencyKey: normalized.idempotencyKey,
      },
    },
  });

  return assessPaymentIntentIdempotency({
    requested: normalized,
    existing,
  });
}


/*
 * Must be invoked only inside an authorized, tenant-scoped
 * transaction using the restricted marketplace DB boundary.
 *
 * PostgreSQL's unique (tenantId, idempotencyKey) constraint
 * arbitrates competing inserts.
 *
 * This function does not establish payment success.
 */
async function createOrReusePaymentIntent({
  tx,
  requested,
  intentId,
} = {}) {
  if (
    !tx ||
    typeof tx.marketplacePaymentIntent?.createMany !== "function" ||
    typeof tx.marketplacePaymentIntent?.findUnique !== "function"
  ) {
    deny("MARKETPLACE_PAYMENT_IDEMPOTENCY_TRANSACTION_REQUIRED");
  }

  const normalized = normalize(requested);

  if (!validText(intentId)) {
    deny("MARKETPLACE_PAYMENT_IDEMPOTENCY_INTENT_ID_INVALID");
  }

  const inserted = await tx.marketplacePaymentIntent.createMany({
    data: [{
      id: intentId,
      ...normalized,
      status: "CREATED",
    }],
    skipDuplicates: true,
  });

  if (
    !inserted ||
    !Number.isInteger(inserted.count) ||
    ![0, 1].includes(inserted.count)
  ) {
    deny("MARKETPLACE_PAYMENT_IDEMPOTENCY_RESULT_INVALID");
  }

  const existing = await tx.marketplacePaymentIntent.findUnique({
    where: {
      tenantId_idempotencyKey: {
        tenantId: normalized.tenantId,
        idempotencyKey: normalized.idempotencyKey,
      },
    },
  });

  if (!existing) {
    deny("MARKETPLACE_PAYMENT_IDEMPOTENCY_RESULT_INVALID");
  }

  const assessed = assessPaymentIntentIdempotency({
    requested: normalized,
    existing,
  });

  if (assessed.decision !== "REUSE_EXISTING") {
    deny("MARKETPLACE_PAYMENT_IDEMPOTENCY_RESULT_INVALID");
  }

  if (inserted.count === 1 && existing.id !== intentId) {
    deny("MARKETPLACE_PAYMENT_IDEMPOTENCY_RESULT_INVALID");
  }

  return Object.freeze({
    decision:
      inserted.count === 1
        ? "CREATED"
        : "REUSED",
    intentId: existing.id,
    paymentVerified: false,
    financialPostingAuthorized: false,
  });
}

module.exports = Object.freeze({
  assessPaymentIntentIdempotency,
  resolvePaymentIntentIdempotency,
  createOrReusePaymentIntent,
});
