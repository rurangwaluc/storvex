"use strict";

/*
 * Marketplace payment lifecycle rules.
 *
 * Pure validation only.
 * No provider calls, database writes, ledger posting,
 * subscription billing or financial activation.
 *
 * The database must independently enforce these rules
 * before payment operations can be enabled.
 */

const INTENT_TRANSITIONS = Object.freeze({
  CREATED: Object.freeze(["PROCESSING", "CANCELLED", "EXPIRED"]),
  PROCESSING: Object.freeze(["PAID", "FAILED", "EXPIRED"]),
  PAID: Object.freeze([]),
  FAILED: Object.freeze([]),
  CANCELLED: Object.freeze([]),
  EXPIRED: Object.freeze([]),
});

const ATTEMPT_TRANSITIONS = Object.freeze({
  CREATED: Object.freeze(["PENDING", "FAILED", "EXPIRED"]),
  PENDING: Object.freeze(["VERIFIED", "FAILED", "EXPIRED"]),
  VERIFIED: Object.freeze([]),
  FAILED: Object.freeze([]),
  EXPIRED: Object.freeze([]),
});

function assertTransition(states, from, to, code) {
  if (
    typeof from !== "string" ||
    typeof to !== "string" ||
    !Object.prototype.hasOwnProperty.call(states, from) ||
    !Object.prototype.hasOwnProperty.call(states, to) ||
    !states[from].includes(to)
  ) {
    const error = new Error(code);
    error.code = code;
    throw error;
  }

  return Object.freeze({ from, to });
}

function assertPaymentIntentTransition(from, to) {
  return assertTransition(
    INTENT_TRANSITIONS,
    from,
    to,
    "MARKETPLACE_PAYMENT_INTENT_TRANSITION_DENIED"
  );
}

function assertPaymentAttemptTransition(from, to) {
  return assertTransition(
    ATTEMPT_TRANSITIONS,
    from,
    to,
    "MARKETPLACE_PAYMENT_ATTEMPT_TRANSITION_DENIED"
  );
}

/*
 * A late provider success is not permission to rewrite a
 * terminal attempt or automatically recognize funds.
 *
 * The verified provider event must be preserved separately
 * by a future protected reconciliation workflow.
 */
function assessLateProviderSuccess({
  intentStatus,
  attemptStatus,
} = {}) {
  if (
    !Object.prototype.hasOwnProperty.call(
      INTENT_TRANSITIONS,
      intentStatus
    ) ||
    !Object.prototype.hasOwnProperty.call(
      ATTEMPT_TRANSITIONS,
      attemptStatus
    )
  ) {
    const error = new Error(
      "MARKETPLACE_PAYMENT_STATE_INVALID"
    );
    error.code = "MARKETPLACE_PAYMENT_STATE_INVALID";
    throw error;
  }

  return Object.freeze({
    reconciliationRequired: true,
    automaticPaymentRecognition: false,
    attemptTransitionAuthorized: false,
    ledgerPostingAuthorized: false,
    settlementAuthorized: false,
  });
}

module.exports = Object.freeze({
  INTENT_TRANSITIONS,
  ATTEMPT_TRANSITIONS,
  assertPaymentIntentTransition,
  assertPaymentAttemptTransition,
  assessLateProviderSuccess,
});
