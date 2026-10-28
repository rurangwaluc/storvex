"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  MAX_ATTEMPTS,
  retryDelay,
  scopedEventKey,
  enqueueSubscriptionEmail,
  claimOneEmail,
  processOneSubscriptionEmail,
} = require("../src/modules/notifications/subscriptionEmailOutbox");

test("retry schedule is bounded", () => {
  assert.equal(retryDelay(1), 60000);
  assert.equal(retryDelay(2), 120000);
  assert.equal(retryDelay(20), 3600000);
  assert.equal(MAX_ATTEMPTS, 5);
});

test("duplicate event cannot create another job", async () => {
  const existing = {
    id: "job1",
    tenantId: "tenant1",
    type: "PAYMENT_CONFIRMED",
    eventKey: scopedEventKey(
      "tenant1",
      "PAYMENT_CONFIRMED:RENEW_payment123"
    ),
    recipientEmail: "owner@example.com",
  };

  const prisma = {
    subscriptionEmailDelivery: {
      async create() {
        const error = new Error("Unique constraint");
        error.code = "P2002";
        throw error;
      },
      async findUnique() {
        return existing;
      },
    },
  };

  const result = await enqueueSubscriptionEmail({
    prisma,
    tenantId: "tenant1",
    eventKey: "PAYMENT_CONFIRMED:RENEW_payment123",
    type: existing.type,
    recipientEmail: "owner@example.com",
    payload: {},
  });

  assert.equal(result, existing);
});

test("email event cannot be reused across tenants", async () => {
  const prisma = {
    subscriptionEmailDelivery: {
      async create() {
        const error = new Error("Unique constraint");
        error.code = "P2002";
        throw error;
      },
      async findUnique() {
        return {
          tenantId: "another-tenant",
          type: "PAYMENT_CONFIRMED",
        };
      },
    },
  };

  await assert.rejects(
    enqueueSubscriptionEmail({
      prisma,
      tenantId: "tenant1",
      eventKey: "PAYMENT_CONFIRMED:RENEW_payment123",
      type: "PAYMENT_CONFIRMED",
      recipientEmail: "owner@example.com",
      payload: {},
    }),
    /identity conflict/
  );
});

test("empty queue makes no delivery call", async () => {
  let calls = 0;

  const prisma = {
    subscriptionEmailDelivery: {
      async findMany() {
        return [];
      },
    },
  };

  const result = await processOneSubscriptionEmail({
    prisma,
    sendEmail: async () => {
      calls++;
    },
  });

  assert.equal(result.processed, false);
  assert.equal(calls, 0);
});

test("conditional claim rejects competing worker", async () => {
  const prisma = {
    subscriptionEmailDelivery: {
      async findMany() {
        return [{
          id: "job1",
          status: "PENDING",
          attempts: 0,
          updatedAt: new Date(),
        }];
      },
      async updateMany() {
        return { count: 0 };
      },
    },
  };

  assert.equal(
    await claimOneEmail({ prisma }),
    null
  );
});

test("verified receipt is handed to injected sender", async () => {
  const now = new Date("2026-10-28T08:00:00Z");
  let sendCalls = 0;
  const updates = [];

  const prisma = {
    subscriptionEmailDelivery: {
      async findMany() {
        return [{
          id: "job1",
          eventKey: "PAYMENT_CONFIRMED:RENEW_payment123",
          recipientEmail: "owner@example.com",
          type: "PAYMENT_CONFIRMED",
          payload: {
            businessName: "Example Boutique",
            planName: "Starter",
            amount: 10000,
            currency: "RWF",
            paymentReference: "RENEW_payment123",
            expiryDate: "2026-11-28",
          },
          status: "PENDING",
          attempts: 0,
          updatedAt: now,
          createdAt: now,
        }];
      },
      async updateMany(args) {
        updates.push(args);
        return { count: 1 };
      },
    },
  };

  const result = await processOneSubscriptionEmail({
    prisma,
    now,
    checkReceiptEligibility: async () => true,
    sendEmail: async email => {
      sendCalls++;
      assert.equal(email.to, "owner@example.com");
      assert.match(email.subject, /payment confirmed/i);
      assert.match(email.text, /10,000 RWF/);
      assert.equal(email.idempotencyKey.length, 64);
      return {
        sent: true,
        messageId: "resend-fake-1",
      };
    },
  });

  assert.equal(result.sent, true);
  assert.equal(sendCalls, 1);
  assert.equal(updates.length, 2);
  assert.equal(
    updates[1].data.providerMessageId,
    "resend-fake-1"
  );
});

test("failed delivery is scheduled for retry", async () => {
  const now = new Date("2026-10-28T08:00:00Z");
  const updates = [];

  const prisma = {
    subscriptionEmailDelivery: {
      async findMany() {
        return [{
          id: "job1",
          eventKey: "EXPIRY_REMINDER_5_DAYS:2026-11-02",
          recipientEmail: "owner@example.com",
          type: "EXPIRY_REMINDER_5_DAYS",
          payload: {
            businessName: "Example Boutique",
            planName: "Starter",
            expiryDate: "2026-11-02",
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

  const result = await processOneSubscriptionEmail({
    prisma,
    now,
    checkReminderEligibility: async () => true,
    sendEmail: async () => ({
      sent: false,
      reason: "SIMULATED_PROVIDER_ERROR",
    }),
  });

  assert.equal(result.sent, false);
  assert.equal(result.retryable, true);
  assert.equal(updates[1].data.status, "RETRY");
  assert.equal(
    updates[1].data.nextAttemptAt.toISOString(),
    "2026-10-28T08:01:00.000Z"
  );
});

test("same expiry reminder is unique for each tenant", async () => {
  const logicalKey =
    "EXPIRY_REMINDER_5_DAYS:2026-11-05";

  assert.notEqual(
    scopedEventKey("tenant-a", logicalKey),
    scopedEventKey("tenant-b", logicalKey)
  );

  assert.equal(
    scopedEventKey("tenant-a", logicalKey),
    scopedEventKey("tenant-a", logicalKey)
  );

  const stored = new Map();

  const prisma = {
    subscriptionEmailDelivery: {
      async create({ data }) {
        if (stored.has(data.eventKey)) {
          const error = new Error("duplicate");
          error.code = "P2002";
          throw error;
        }
        stored.set(data.eventKey, data);
        return data;
      },
      async findUnique({ where }) {
        return stored.get(where.eventKey) || null;
      },
    },
  };

  const jobs = [];

  for (const tenantId of ["tenant-a", "tenant-b"]) {
    jobs.push(await enqueueSubscriptionEmail({
      prisma,
      tenantId,
      eventKey: logicalKey,
      type: "EXPIRY_REMINDER_5_DAYS",
      recipientEmail: `${tenantId}@example.com`,
      payload: {
        expiryDate: "2026-11-05",
      },
    }));
  }

  assert.equal(jobs.length, 2);
  assert.equal(stored.size, 2);
  assert.notEqual(jobs[0].eventKey, jobs[1].eventKey);

  const repeat = await enqueueSubscriptionEmail({
    prisma,
    tenantId: "tenant-a",
    eventKey: logicalKey,
    type: "EXPIRY_REMINDER_5_DAYS",
    recipientEmail: "tenant-a@example.com",
    payload: { expiryDate: "2026-11-05" },
  });

  assert.equal(repeat.eventKey, jobs[0].eventKey);
  assert.equal(stored.size, 2);
});

test("duplicate event cannot silently change recipient", async () => {
  const key = "PAYMENT_CONFIRMED:RENEW_payment123";

  const prisma = {
    subscriptionEmailDelivery: {
      async create() {
        const error = new Error("duplicate");
        error.code = "P2002";
        throw error;
      },
      async findUnique() {
        return {
          eventKey: scopedEventKey("tenant1", key),
          tenantId: "tenant1",
          type: "PAYMENT_CONFIRMED",
          recipientEmail: "original@example.com",
        };
      },
    },
  };

  await assert.rejects(
    enqueueSubscriptionEmail({
      prisma,
      tenantId: "tenant1",
      eventKey: key,
      type: "PAYMENT_CONFIRMED",
      recipientEmail: "different@example.com",
      payload: {},
    }),
    /identity conflict/
  );
});


test("renewed subscription cancels an outdated reminder", async () => {
  const now = new Date("2026-10-28T08:00:00Z");
  const changes = [];
  let delivered = false;

  const prisma = {
    subscriptionEmailDelivery: {
      async findMany() {
        return [{
          id: "old-reminder",
          tenantId: "tenant1",
          eventKey: "reminder-stable-key",
          type: "EXPIRY_REMINDER_5_DAYS",
          recipientEmail: "owner@example.com",
          payload: {
            expiryDate: "2026-11-02",
            businessName: "Example",
            planName: "Starter",
          },
          status: "PENDING",
          attempts: 0,
          updatedAt: now,
          createdAt: now,
        }];
      },
      async updateMany(args) {
        changes.push(args);
        return { count: 1 };
      },
    },
  };

  const result = await processOneSubscriptionEmail({
    prisma,
    now,
    checkReminderEligibility: async ({
      tenantId,
      expiryDate,
    }) => {
      assert.equal(tenantId, "tenant1");
      assert.equal(expiryDate, "2026-11-02");
      return false; // Renewal changed the expiry date.
    },
    sendEmail: async () => {
      delivered = true;
      return { sent: true };
    },
  });

  assert.equal(result.cancelled, true);
  assert.equal(result.sent, false);
  assert.equal(delivered, false);
  assert.equal(changes[1].data.status, "CANCELLED");
});

test("reminders fail closed without eligibility checking", async () => {
  const now = new Date("2026-10-28T08:00:00Z");
  let delivered = false;
  const changes = [];

  const prisma = {
    subscriptionEmailDelivery: {
      async findMany() {
        return [{
          id: "reminder",
          tenantId: "tenant1",
          eventKey: "reminder-key",
          type: "EXPIRY_REMINDER_1_DAY",
          recipientEmail: "owner@example.com",
          payload: {
            expiryDate: "2026-10-29",
          },
          status: "PENDING",
          attempts: 0,
          updatedAt: now,
        }];
      },
      async updateMany(args) {
        changes.push(args);
        return { count: 1 };
      },
    },
  };

  const result = await processOneSubscriptionEmail({
    prisma,
    now,
    sendEmail: async () => {
      delivered = true;
    },
  });

  assert.equal(result.sent, false);
  assert.equal(result.retryable, true);
  assert.equal(delivered, false);
  assert.equal(changes[1].data.status, "RETRY");
});
