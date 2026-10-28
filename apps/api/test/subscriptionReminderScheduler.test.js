"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  queueDueSubscriptionReminders,
} = require("../src/modules/notifications/subscriptionReminderScheduler");

function fixture({
  now = "2026-10-31T09:00:00Z",
  endDate = "2026-11-05T08:00:00Z",
  status = "ACTIVE",
  accessMode = "ACTIVE",
  lastPaymentAt = "2026-10-01T10:00:00Z",
  ownerActive = true,
  tenantCount = 1,
} = {}) {
  const records = new Map();
  const tenants = Array.from(
    { length: tenantCount },
    (_, index) => ({
      id: `tenant-${index + 1}`,
      name: `Business ${index + 1}`,
      status,
      timezone: "Africa/Kigali",
      subscription: {
        status: "ACTIVE",
        accessMode,
        endDate: new Date(endDate),
        trialEndDate: null,
        lastPaymentAt: lastPaymentAt
          ? new Date(lastPaymentAt)
          : null,
        planKey: "STARTER",
      },
    })
  );

  const prisma = {
    tenant: {
      async findMany({ where, take }) {
        return tenants
          .filter(tenant =>
            tenant.status === "ACTIVE" &&
            (!where.id || tenant.id > where.id.gt)
          )
          .slice(0, take)
          .map(tenant => ({ id: tenant.id }));
      },
      async findUnique({ where }) {
        return tenants.find(t => t.id === where.id) || null;
      },
    },
    user: {
      async findMany({ where }) {
        return ownerActive
          ? [{
              id: `owner-${where.tenantId}`,
              email: `${where.tenantId}@example.com`,
            }]
          : [];
      },
    },
    subscriptionEmailDelivery: {
      async create({ data }) {
        if (records.has(data.eventKey)) {
          const error = new Error("Duplicate event");
          error.code = "P2002";
          throw error;
        }
        const record = { id: `${records.size + 1}`, ...data };
        records.set(data.eventKey, record);
        return record;
      },
      async findUnique({ where }) {
        return records.get(where.eventKey) || null;
      },
    },
  };

  return {
    prisma,
    now: new Date(now),
    records,
  };
}

test("queues a five-day reminder for an active owner", async () => {
  const f = fixture();
  const result = await queueDueSubscriptionReminders(f);

  assert.equal(result.scanned, 1);
  assert.equal(result.queued, 1);
  assert.equal(f.records.size, 1);

  const [record] = f.records.values();

  assert.equal(record.type, "EXPIRY_REMINDER_5_DAYS");
  assert.equal(record.recipientEmail, "tenant-1@example.com");
});

test("queues independent reminders for two businesses", async () => {
  const f = fixture({ tenantCount: 2 });

  await queueDueSubscriptionReminders({
    ...f,
    pageSize: 1,
  });

  assert.equal(f.records.size, 2);
});

test("repeated scheduler runs reuse the existing event", async () => {
  const f = fixture();

  await queueDueSubscriptionReminders(f);
  await queueDueSubscriptionReminders(f);

  assert.equal(f.records.size, 1);
});

test("suspended businesses are skipped", async () => {
  const f = fixture({ status: "SUSPENDED" });

  const result = await queueDueSubscriptionReminders(f);

  assert.equal(result.queued, 0);
  assert.equal(f.records.size, 0);
});

test("active trials are excluded", async () => {
  const f = fixture({ accessMode: "TRIAL" });

  const result = await queueDueSubscriptionReminders(f);

  assert.equal(result.queued, 0);
});

test("missing payment history is excluded", async () => {
  const f = fixture({ lastPaymentAt: null });

  const result = await queueDueSubscriptionReminders(f);

  assert.equal(result.queued, 0);
});

test("no active owner means no reminder", async () => {
  const f = fixture({ ownerActive: false });

  const result = await queueDueSubscriptionReminders(f);

  assert.equal(result.queued, 0);
});

test("subscriptions not due receive no reminder", async () => {
  const f = fixture({
    endDate: "2026-11-20T08:00:00Z",
  });

  const result = await queueDueSubscriptionReminders(f);

  assert.equal(result.queued, 0);
});

test("expiry notices are not queued before actual expiry", async () => {
  const f = fixture({
    now: "2026-11-05T00:00:00Z",
  });

  const result = await queueDueSubscriptionReminders(f);

  assert.equal(result.queued, 0);
});

test("expired paid subscriptions receive an expiry notice", async () => {
  const f = fixture({
    now: "2026-11-05T09:00:00Z",
  });

  const result = await queueDueSubscriptionReminders(f);

  assert.equal(result.queued, 1);

  const [record] = f.records.values();
  assert.equal(record.type, "SUBSCRIPTION_EXPIRED");
});

test("invalid scheduler configuration fails closed", async () => {
  const f = fixture();

  await assert.rejects(
    queueDueSubscriptionReminders({
      ...f,
      pageSize: 0,
    }),
    /Invalid reminder scheduler configuration/
  );
});
