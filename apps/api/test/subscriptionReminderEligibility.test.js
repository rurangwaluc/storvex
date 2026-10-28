"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  loadEligibleSubscriptionOwner,
  createSubscriptionReminderEligibility,
} = require("../src/modules/notifications/subscriptionReminderEligibility");

const today = new Date("2026-10-31T09:00:00Z");
const expiry = new Date("2026-11-05T08:00:00Z");

function fixture({
  tenantStatus = "ACTIVE",
  subscriptionStatus = "ACTIVE",
  accessMode = "ACTIVE",
  lastPaymentAt = new Date("2026-10-01T10:00:00Z"),
  trialEndDate = null,
  endDate = expiry,
  ownerEmail = "owner@example.com",
  ownerActive = true,
} = {}) {
  let ownerQueries = 0;

  const prisma = {
    tenant: {
      async findUnique() {
        return {
          id: "tenant1",
          name: "Example Boutique",
          status: tenantStatus,
          timezone: "Africa/Kigali",
          subscription: {
            status: subscriptionStatus,
            accessMode,
            lastPaymentAt,
            trialEndDate,
            endDate,
            planKey: "STARTER",
          },
        };
      },
    },
    user: {
      async findMany({ where }) {
        ownerQueries++;
        assert.equal(where.tenantId, "tenant1");
        assert.equal(where.role, "OWNER");
        assert.equal(where.isActive, true);

        return ownerActive
          ? [{ id: "owner1", email: ownerEmail }]
          : [];
      },
    },
  };

  return {
    prisma,
    getOwnerQueries: () => ownerQueries,
  };
}

function check(prisma, overrides = {}) {
  return createSubscriptionReminderEligibility({ prisma })({
    tenantId: "tenant1",
    type: "EXPIRY_REMINDER_5_DAYS",
    expiryDate: "2026-11-05",
    recipientEmail: "owner@example.com",
    now: today,
    ...overrides,
  });
}

test("active paid owner is eligible on exact reminder day", async () => {
  const { prisma } = fixture();
  assert.equal(await check(prisma), true);
});

test("suspended tenant never receives reminders", async () => {
  const f = fixture({ tenantStatus: "SUSPENDED" });
  assert.equal(await check(f.prisma), false);
  assert.equal(f.getOwnerQueries(), 0);
});

test("suspended subscription never receives reminders", async () => {
  assert.equal(
    await check(fixture({
      subscriptionStatus: "SUSPENDED",
    }).prisma),
    false
  );
});

test("trial access is excluded", async () => {
  assert.equal(
    await check(fixture({ accessMode: "TRIAL" }).prisma),
    false
  );
});

test("still-running trial is excluded even if paid in advance", async () => {
  assert.equal(
    await check(fixture({
      trialEndDate: new Date("2026-11-03T08:00:00Z"),
    }).prisma),
    false
  );
});

test("no paid history means no paid expiry email", async () => {
  assert.equal(
    await check(fixture({ lastPaymentAt: null }).prisma),
    false
  );
});

test("only active owners can receive reminders", async () => {
  assert.equal(
    await check(fixture({ ownerActive: false }).prisma),
    false
  );
});

test("recipient must remain the selected owner", async () => {
  assert.equal(
    await check(fixture().prisma, {
      recipientEmail: "former-owner@example.com",
    }),
    false
  );
});

test("renewal changes expiry and invalidates old reminder", async () => {
  assert.equal(
    await check(fixture({
      endDate: new Date("2026-12-05T08:00:00Z"),
    }).prisma),
    false
  );
});

test("expiry notice cannot be sent before actual expiry", async () => {
  assert.equal(
    await check(fixture().prisma, {
      type: "SUBSCRIPTION_EXPIRED",
      now: new Date("2026-11-05T00:00:00Z"),
    }),
    false
  );
});

test("expiry notice is eligible after actual expiry", async () => {
  assert.equal(
    await check(fixture().prisma, {
      type: "SUBSCRIPTION_EXPIRED",
      now: new Date("2026-11-05T09:00:00Z"),
    }),
    true
  );
});

test("owner lookup returns no fallback staff recipient", async () => {
  const result = await loadEligibleSubscriptionOwner({
    prisma: fixture({ ownerActive: false }).prisma,
    tenantId: "tenant1",
  });

  assert.equal(result, null);
});
