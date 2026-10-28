"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  buildSubscriptionEmail,
} = require("../src/modules/notifications/subscriptionEmailTemplates");

test("all four subscription emails share premium branding", () => {
  for (const type of [
    "EXPIRY_REMINDER_5_DAYS",
    "EXPIRY_REMINDER_1_DAY",
    "SUBSCRIPTION_EXPIRED",
    "PAYMENT_CONFIRMED",
  ]) {
    const email = buildSubscriptionEmail({
      type,
      businessName: "STORVEX Test Business",
      planName: "Growth",
      expiryDate: "2026-11-02",
      amount: 25000,
      currency: "RWF",
      paymentReference: "RENEW_DEMO_12345",
    });

    assert.match(email.html, /storvex-header-tricolor\.png/);
    assert.match(email.html, /STORVEX Test Business/);
    assert.match(email.html, /Subscription plan/);
    assert.match(email.html, /viewport/);
    assert.match(email.html, /<table/);
    assert.match(email.text, /STORVEX Test Business/);
  }
});

test("payment email presents a structured receipt", () => {
  const email = buildSubscriptionEmail({
    type: "PAYMENT_CONFIRMED",
    businessName: "Example Boutique",
    planName: "Growth",
    amount: 25000,
    currency: "RWF",
    paymentReference: "RENEW_DEMO_12345",
    queuedAfterTrial: true,
  });

  assert.match(email.html, /Payment status/);
  assert.match(email.html, /Confirmed/);
  assert.match(email.html, /25,000 RWF/);
  assert.match(email.html, /RENEW_DEMO_12345/);
  assert.match(email.html, /after your current trial ends/);
});

test("verified HTTPS action renders coral CTA", () => {
  const email = buildSubscriptionEmail({
    type: "EXPIRY_REMINDER_5_DAYS",
    expiryDate: "2026-11-02",
    renewalUrl: "https://www.storvex.rw/",
  });

  assert.match(email.html, /#ff5961/);
  assert.match(email.html, /Review subscription/);
  assert.match(email.html, /https:\/\/www\.storvex\.rw\//);
});

test("no action button appears without a safe URL", () => {
  const email = buildSubscriptionEmail({
    type: "SUBSCRIPTION_EXPIRED",
    expiryDate: "2026-11-02",
    renewalUrl: "javascript:alert(1)",
  });

  assert.doesNotMatch(email.html, /javascript:/);
  assert.doesNotMatch(email.html, /Review subscription<\/a>/);
});

test("business data remains HTML escaped", () => {
  const email = buildSubscriptionEmail({
    type: "EXPIRY_REMINDER_1_DAY",
    expiryDate: "2026-11-02",
    businessName: '<script>alert("x")</script>',
  });

  assert.doesNotMatch(email.html, /<script>/);
  assert.match(email.html, /&lt;script&gt;/);
});
