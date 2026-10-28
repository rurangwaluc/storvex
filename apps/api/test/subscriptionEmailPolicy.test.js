"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  calendarDate,
  subscriptionEmailDue,
  paymentConfirmationDue,
} = require("../src/modules/notifications/subscriptionEmailPolicy");

const {
  buildSubscriptionEmail,
} = require("../src/modules/notifications/subscriptionEmailTemplates");

test("reminder is due exactly five calendar days before expiry", () => {
  const result = subscriptionEmailDue({
    endDate: "2026-11-05T08:00:00Z",
    now: "2026-10-31T09:00:00Z",
    paid: true,
  });

  assert.equal(result.type, "EXPIRY_REMINDER_5_DAYS");
  assert.equal(
    result.dedupeKey,
    "EXPIRY_REMINDER_5_DAYS:2026-11-05"
  );
});

test("one-day reminder and expiry use tenant calendar days", () => {
  const endDate = "2026-11-05T00:30:00Z";

  assert.equal(
    subscriptionEmailDue({
      endDate,
      now: "2026-11-04T00:20:00Z",
      paid: true,
    }).type,
    "EXPIRY_REMINDER_1_DAY"
  );

  assert.equal(
    subscriptionEmailDue({
      endDate,
      now: "2026-11-05T00:20:00Z",
      paid: true,
    }).type,
    "SUBSCRIPTION_EXPIRED"
  );
});

test("timezone boundary uses tenant's local date", () => {
  assert.equal(
    calendarDate(
      "2026-11-04T23:30:00Z",
      "Africa/Kigali"
    ).key,
    "2026-11-05"
  );

  assert.equal(
    calendarDate(
      "2026-11-04T23:30:00Z",
      "UTC"
    ).key,
    "2026-11-04"
  );
});

test("no reminder outside selected days", () => {
  assert.equal(
    subscriptionEmailDue({
      endDate: "2026-11-05T08:00:00Z",
      now: "2026-11-02T08:00:00Z",
      paid: true,
    }),
    null
  );
});

test("trial or unconfirmed subscription is not treated as paid", () => {
  assert.equal(
    subscriptionEmailDue({
      endDate: "2026-11-05T08:00:00Z",
      now: "2026-10-31T08:00:00Z",
      paid: false,
    }),
    null
  );
});

test("payment receipt requires successful applied payment", () => {
  assert.equal(
    paymentConfirmationDue({
      paymentReference: "RENEW_payment123",
      paymentStatus: "SUCCESS",
      attemptStatus: "APPLIED",
    }).dedupeKey,
    "PAYMENT_CONFIRMED:RENEW_payment123"
  );

  assert.equal(
    paymentConfirmationDue({
      paymentReference: "RENEW_payment123",
      paymentStatus: "PENDING",
      attemptStatus: "VERIFIED",
    }),
    null
  );
});

test("branded reminder includes date and safe renewal link", () => {
  const email = buildSubscriptionEmail({
    type: "EXPIRY_REMINDER_5_DAYS",
    businessName: "Example Boutique",
    planName: "Starter",
    expiryDate: "2026-11-05",
    renewalUrl: "https://storvex.com/app/settings/billing",
  });

  assert.match(email.subject, /5 days/);
  assert.match(email.html, /STORVEX/);
  assert.match(email.html, /Example Boutique/);
  assert.match(email.html, /2026-11-05/);
  assert.match(email.html, /https:\/\/storvex.com/);
});

test("verified payment confirmation includes amount and reference", () => {
  const email = buildSubscriptionEmail({
    type: "PAYMENT_CONFIRMED",
    businessName: "Example Boutique",
    planName: "Starter",
    amount: 28500,
    currency: "RWF",
    paymentReference: "RENEW_payment123",
    expiryDate: "2027-02-05",
  });

  assert.match(email.text, /28,500 RWF/);
  assert.match(email.text, /RENEW_payment123/);
  assert.match(email.text, /renewal has been applied/i);
  assert.doesNotMatch(email.text, /2027-02-05/);
});

test("HTML escapes business data and rejects unsafe links", () => {
  const email = buildSubscriptionEmail({
    type: "SUBSCRIPTION_EXPIRED",
    businessName: '<img src=x onerror="x">',
    planName: "Starter",
    expiryDate: "2026-11-05",
    renewalUrl: "javascript:alert(1)",
  });

  assert.match(
    email.html,
    /<img src="https:\/\/www\.storvex\.rw\/storvex-header-tricolor\.png"/
  );
  assert.doesNotMatch(email.html, /<img src=x/);
  assert.match(email.html, /&lt;img src=x onerror=/);
  assert.match(email.html, /&lt;img/);
  assert.doesNotMatch(email.html, /href="javascript:/);
});

test("malformed payment confirmation cannot generate a receipt", () => {
  assert.throws(() =>
    buildSubscriptionEmail({
      type: "PAYMENT_CONFIRMED",
      businessName: "Example",
      planName: "Starter",
      amount: -100,
      currency: "RWF",
      paymentReference: "RENEW_payment123",
      expiryDate: "2026-11-05",
    })
  );
});


test("queued trial payment confirms purchase, not immediate activation", () => {
  const email = buildSubscriptionEmail({
    type: "PAYMENT_CONFIRMED",
    businessName: "Example Boutique",
    planName: "Starter",
    amount: 28500,
    currency: "RWF",
    paymentReference: "RENEW_trialpayment123",
    queuedAfterTrial: true,
  });

  assert.match(email.subject, /payment confirmed/i);
  assert.match(email.text, /28,500 RWF/);
  assert.match(email.text, /after your current trial ends/i);
  assert.doesNotMatch(email.text, /renewal has been applied/i);
});

test("historical payment receipt does not claim current expiry", () => {
  const email = buildSubscriptionEmail({
    type: "PAYMENT_CONFIRMED",
    businessName: "Example Boutique",
    planName: "Starter",
    amount: 10000,
    currency: "RWF",
    paymentReference: "RENEW_historical123",
    expiryDate: "2028-01-01",
  });

  assert.doesNotMatch(email.text, /2028-01-01/);
  assert.doesNotMatch(email.html, /2028-01-01/);
});
