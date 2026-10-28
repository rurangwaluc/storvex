"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(
  path.join(
    __dirname,
    "../src/modules/payments/verifiedPaymentFinalization.js"
  ),
  "utf8"
);

test("renewal history is recorded in activation transaction", () => {
  const transactionStart = source.indexOf(
    "return finalizeVerifiedPayment({"
  );

  const subscriptionUpdate = source.indexOf(
    "const updated = await tx.subscription.update({",
    transactionStart
  );

  const historyUpdate = source.indexOf(
    "const history = await tx.payment.updateMany({",
    subscriptionUpdate
  );

  const activationReturn = source.indexOf(
    "queuedAfterTrial: transition.queued",
    historyUpdate
  );

  assert.ok(transactionStart >= 0);
  assert.ok(subscriptionUpdate > transactionStart);
  assert.ok(historyUpdate > subscriptionUpdate);
  assert.ok(activationReturn > historyUpdate);
});

test("payment history is conditionally guarded", () => {
  assert.ok(source.includes(
    'status: "SUCCESS",\n' +
    '          renewalQueuedAfterTrial: null,'
  ));

  assert.ok(source.includes(
    "if (history.count !== 1)"
  ));

  assert.ok(source.includes(
    'reject("Renewal activation history could not be recorded")'
  ));
});

test("stored and returned outcomes use the same decision", () => {
  const stored = source.split(
    "renewalQueuedAfterTrial: transition.queued"
  ).length - 1;

  const returned = source.split(
    "queuedAfterTrial: transition.queued"
  ).length - 1;

  assert.equal(stored, 1);
  assert.equal(returned, 1);
});
