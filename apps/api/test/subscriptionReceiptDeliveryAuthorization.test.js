"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  processOneSubscriptionEmail,
} = require("../src/modules/notifications/subscriptionEmailOutbox");

function fixture() {
  const now = new Date("2026-10-28T08:00:00Z");
  const changes = [];
  let state = "PENDING";

  const job = {
    id: "receipt-authorization-test",
    tenantId: "tenant1",
    eventKey: "PAYMENT_CONFIRMED:RENEW_auth_test123",
    type: "PAYMENT_CONFIRMED",
    recipientEmail: "former-owner@example.com",
    payload: {
      businessName: "Example Boutique",
      planName: "Starter",
      amount: 10000,
      currency: "RWF",
      paymentReference: "RENEW_auth_test123",
      queuedAfterTrial: false,
    },
    status: "PENDING",
    attempts: 0,
    updatedAt: now,
    createdAt: now,
    nextAttemptAt: now,
  };

  const prisma = {
    subscriptionEmailDelivery: {
      async findMany() {
        return state === "PENDING" ? [job] : [];
      },
      async updateMany({ where, data }) {
        changes.push({ where, data });

        if (where.status !== state) {
          return { count: 0 };
        }

        state = data.status;

        return { count: 1 };
      },
    },
  };

  return {
    prisma,
    now,
    changes,
    getStatus: () => state,
  };
}

test("unauthorized receipt is cancelled before provider call", async () => {
  const f = fixture();
  let checks = 0;
  let sends = 0;

  const result = await processOneSubscriptionEmail({
    prisma: f.prisma,
    now: f.now,
    checkReceiptEligibility: async args => {
      checks++;
      assert.equal(args.tenantId, "tenant1");
      assert.equal(
        args.recipientEmail,
        "former-owner@example.com"
      );
      assert.equal(
        args.paymentReference,
        "RENEW_auth_test123"
      );
      return false;
    },
    sendEmail: async () => {
      sends++;
      throw new Error("UNAUTHORIZED_SEND");
    },
  });

  assert.equal(checks, 1);
  assert.equal(sends, 0);
  assert.equal(result.processed, true);
  assert.equal(result.sent, false);
  assert.equal(result.cancelled, true);
  assert.equal(f.getStatus(), "CANCELLED");
  assert.equal(f.changes.length, 2);
  assert.equal(f.changes[1].data.leaseUntil, null);
});

test("authorized receipt follows normal delivery path", async () => {
  const f = fixture();
  let checks = 0;
  let sends = 0;

  const result = await processOneSubscriptionEmail({
    prisma: f.prisma,
    now: f.now,
    checkReceiptEligibility: async () => {
      checks++;
      return true;
    },
    sendEmail: async email => {
      sends++;
      assert.equal(email.to, "former-owner@example.com");
      assert.equal(email.idempotencyKey.length, 64);

      return {
        sent: true,
        messageId: "FAKE_AUTHORIZED_RECEIPT",
      };
    },
  });

  assert.equal(checks, 1);
  assert.equal(sends, 1);
  assert.equal(result.sent, true);
  assert.equal(f.getStatus(), "SENT");
  assert.equal(
    f.changes[1].data.providerMessageId,
    "FAKE_AUTHORIZED_RECEIPT"
  );
});

test("missing receipt check never contacts provider", async () => {
  const f = fixture();
  let sends = 0;

  const result = await processOneSubscriptionEmail({
    prisma: f.prisma,
    now: f.now,
    sendEmail: async () => {
      sends++;
      throw new Error("UNAUTHORIZED_SEND");
    },
  });

  assert.equal(sends, 0);
  assert.equal(result.sent, false);
  assert.equal(result.retryable, true);
  assert.equal(f.getStatus(), "RETRY");
  assert.match(
    f.changes[1].data.lastError,
    /RECEIPT_ELIGIBILITY_CHECK_REQUIRED/
  );
});
