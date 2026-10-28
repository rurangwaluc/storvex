"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createSubscriptionResendSender,
} = require("../src/modules/notifications/subscriptionResendAdapter");

const {
  processOneSubscriptionEmail,
} = require("../src/modules/notifications/subscriptionEmailOutbox");

const env = {
  STORVEX_SUBSCRIPTION_EMAIL_DELIVERY_ENABLED: "true",
  RESEND_API_KEY: "re_FAKE_TIMEOUT_TEST",
  RESEND_FROM: "STORVEX <test@example.com>",
};

const email = {
  to: "owner@example.com",
  subject: "STORVEX payment confirmed",
  text: "Your payment is confirmed.",
  html: "<p>Your payment is confirmed.</p>",
  idempotencyKey: "b".repeat(64),
};

function fakeOutbox() {
  const now = new Date("2026-10-28T08:00:00Z");
  const updates = [];

  const prisma = {
    subscriptionEmailDelivery: {
      async findMany() {
        return [{
          id: "timeout-job",
          tenantId: "tenant1",
          eventKey: "PAYMENT_CONFIRMED:RENEW_timeout123",
          type: "PAYMENT_CONFIRMED",
          recipientEmail: "owner@example.com",
          payload: {
            businessName: "Example Boutique",
            planName: "Starter",
            amount: 10000,
            currency: "RWF",
            paymentReference: "RENEW_timeout123",
          },
          status: "PENDING",
          attempts: 0,
          updatedAt: now,
        }];
      },
      async updateMany(args) {
        updates.push(args);
        return { count: 1 };
      },
    },
  };

  return { prisma, now, updates };
}

test("timeout configuration cannot exceed safe lease budget", () => {
  class FakeResend {}

  assert.throws(
    () => createSubscriptionResendSender({
      env,
      ResendClass: FakeResend,
      timeoutMs: 120000,
    }),
    /Invalid subscription email timeout/
  );
});

test("unanswered provider request has unknown outcome", async () => {
  class FakeResend {
    constructor() {
      this.emails = {
        send: () => new Promise(() => {}),
      };
    }
  }

  const sender = createSubscriptionResendSender({
    env,
    ResendClass: FakeResend,
    timeoutMs: 10,
  });

  await assert.rejects(
    sender(email),
    error =>
      error.code === "SUBSCRIPTION_EMAIL_OUTCOME_UNKNOWN"
  );
});

test("unknown outcome is held for review, not retried", async () => {
  const f = fakeOutbox();

  const result = await processOneSubscriptionEmail({
    prisma: f.prisma,
    now: f.now,
    checkReceiptEligibility: async () => true,
    sendEmail: async () => {
      const error = new Error("Provider timed out");
      error.code = "SUBSCRIPTION_EMAIL_OUTCOME_UNKNOWN";
      throw error;
    },
  });

  assert.equal(result.sent, false);
  assert.equal(result.uncertain, true);
  assert.equal(result.retryable, false);

  assert.equal(f.updates.length, 2);
  assert.equal(f.updates[1].data.status, "UNCERTAIN");
  assert.equal(f.updates[1].data.leaseUntil, null);
});

test("ordinary failed delivery still follows retry schedule", async () => {
  const f = fakeOutbox();

  const result = await processOneSubscriptionEmail({
    prisma: f.prisma,
    now: f.now,
    sendEmail: async () => ({
      sent: false,
      reason: "PROVIDER_REJECTED_REQUEST",
    }),
  });

  assert.equal(result.sent, false);
  assert.equal(result.retryable, true);
  assert.equal(result.uncertain, false);
  assert.equal(f.updates[1].data.status, "RETRY");
});

test("confirmed provider success is still marked sent", async () => {
  class FakeResend {
    constructor() {
      this.emails = {
        send: async () => ({
          data: { id: "fake-provider-message-id" },
        }),
      };
    }
  }

  const sender = createSubscriptionResendSender({
    env,
    ResendClass: FakeResend,
    timeoutMs: 100,
  });

  const result = await sender(email);

  assert.equal(result.sent, true);
  assert.equal(
    result.messageId,
    "fake-provider-message-id"
  );
});
