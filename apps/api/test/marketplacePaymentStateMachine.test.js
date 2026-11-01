"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  INTENT_TRANSITIONS,
  ATTEMPT_TRANSITIONS,
  assertPaymentIntentTransition,
  assertPaymentAttemptTransition,
} = require(
  "../src/modules/marketplace/marketplacePaymentStateMachine"
);

test("payment intent permits defined transitions", () => {
  for (const [from, targets] of Object.entries(INTENT_TRANSITIONS)) {
    for (const to of targets) {
      assert.deepEqual(
        assertPaymentIntentTransition(from, to),
        { from, to }
      );
    }
  }
});

test("payment attempt permits defined transitions", () => {
  for (const [from, targets] of Object.entries(ATTEMPT_TRANSITIONS)) {
    for (const to of targets) {
      assert.deepEqual(
        assertPaymentAttemptTransition(from, to),
        { from, to }
      );
    }
  }
});

test("payment intent rejects every undefined transition", () => {
  for (const from of Object.keys(INTENT_TRANSITIONS)) {
    for (const to of Object.keys(INTENT_TRANSITIONS)) {
      if (INTENT_TRANSITIONS[from].includes(to)) continue;

      assert.throws(
        () => assertPaymentIntentTransition(from, to),
        {
          code: "MARKETPLACE_PAYMENT_INTENT_TRANSITION_DENIED",
        }
      );
    }
  }
});

test("payment attempt rejects every undefined transition", () => {
  for (const from of Object.keys(ATTEMPT_TRANSITIONS)) {
    for (const to of Object.keys(ATTEMPT_TRANSITIONS)) {
      if (ATTEMPT_TRANSITIONS[from].includes(to)) continue;

      assert.throws(
        () => assertPaymentAttemptTransition(from, to),
        {
          code: "MARKETPLACE_PAYMENT_ATTEMPT_TRANSITION_DENIED",
        }
      );
    }
  }
});

test("unknown and malformed payment states fail closed", () => {
  for (const value of [
    undefined,
    null,
    "",
    "paid",
    "UNKNOWN",
    " VERIFIED ",
  ]) {
    assert.throws(
      () => assertPaymentIntentTransition("CREATED", value)
    );

    assert.throws(
      () => assertPaymentAttemptTransition("CREATED", value)
    );
  }
});

test("verified payment attempts cannot be reopened", () => {
  for (const to of Object.keys(ATTEMPT_TRANSITIONS)) {
    assert.throws(
      () => assertPaymentAttemptTransition("VERIFIED", to)
    );
  }
});

test("failed or expired attempts cannot be reused", () => {
  for (const from of ["FAILED", "EXPIRED"]) {
    for (const to of Object.keys(ATTEMPT_TRANSITIONS)) {
      assert.throws(
        () => assertPaymentAttemptTransition(from, to)
      );
    }
  }
});

test("paid payment intents cannot be reopened", () => {
  for (const to of Object.keys(INTENT_TRANSITIONS)) {
    assert.throws(
      () => assertPaymentIntentTransition("PAID", to)
    );
  }
});

test("state definitions cannot be modified", () => {
  assert.ok(Object.isFrozen(INTENT_TRANSITIONS));
  assert.ok(Object.isFrozen(ATTEMPT_TRANSITIONS));

  for (const targets of Object.values(INTENT_TRANSITIONS)) {
    assert.ok(Object.isFrozen(targets));
  }

  for (const targets of Object.values(ATTEMPT_TRANSITIONS)) {
    assert.ok(Object.isFrozen(targets));
  }
});

test("late provider success requires reconciliation", () => {
  const {
    assessLateProviderSuccess,
  } = require(
    "../src/modules/marketplace/marketplacePaymentStateMachine"
  );

  for (const status of ["FAILED", "EXPIRED"]) {
    const result = assessLateProviderSuccess({
      intentStatus: "PROCESSING",
      attemptStatus: status,
    });

    assert.equal(result.reconciliationRequired, true);
    assert.equal(result.automaticPaymentRecognition, false);
    assert.equal(result.attemptTransitionAuthorized, false);
    assert.equal(result.ledgerPostingAuthorized, false);
    assert.equal(result.settlementAuthorized, false);
  }
});

test("late confirmation rejects unknown payment states", () => {
  const {
    assessLateProviderSuccess,
  } = require(
    "../src/modules/marketplace/marketplacePaymentStateMachine"
  );

  assert.throws(() => assessLateProviderSuccess({
    intentStatus: "UNKNOWN",
    attemptStatus: "EXPIRED",
  }));
});
