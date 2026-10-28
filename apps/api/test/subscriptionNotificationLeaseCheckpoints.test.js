"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  queueDueSubscriptionReminders,
} = require(
  "../src/modules/notifications/subscriptionReminderScheduler"
);

const {
  queueVerifiedPaymentReceipts,
} = require(
  "../src/modules/notifications/subscriptionPaymentReceipts"
);

function reminderFixture() {
  let scans = 0;

  return {
    prisma: {
      tenant: {
        async findMany() {
          scans++;
          return [];
        },
      },
      subscriptionEmailDelivery: {},
    },
    scans: () => scans,
  };
}

function receiptFixture() {
  let scans = 0;

  return {
    prisma: {
      payment: {
        async findMany() {
          scans++;
          return [];
        },
      },
      paymentAttempt: {
        async findFirst() {
          throw new Error("UNEXPECTED_PAYMENT_LOOKUP");
        },
      },
      tenant: {
        async findUnique() {
          throw new Error("UNEXPECTED_TENANT_LOOKUP");
        },
      },
      user: {
        async findMany() {
          throw new Error("UNEXPECTED_OWNER_LOOKUP");
        },
      },
      subscriptionEmailDelivery: {},
    },
    scans: () => scans,
  };
}

test("reminder scan checks ownership before reading", async () => {
  const f = reminderFixture();
  let checks = 0;

  const result = await queueDueSubscriptionReminders({
    prisma: f.prisma,
    assertLeaseOwnership: async () => {
      checks++;
      return true;
    },
  });

  assert.equal(checks, 1);
  assert.equal(f.scans(), 1);
  assert.equal(result.scanned, 0);
});

test("reminder scan stops when lease is lost", async () => {
  const f = reminderFixture();

  await assert.rejects(
    queueDueSubscriptionReminders({
      prisma: f.prisma,
      assertLeaseOwnership: async () => {
        throw new Error("LEASE_LOST");
      },
    }),
    /LEASE_LOST/
  );

  assert.equal(f.scans(), 0);
});

test("receipt scan checks ownership before reading", async () => {
  const f = receiptFixture();
  let checks = 0;

  const result = await queueVerifiedPaymentReceipts({
    prisma: f.prisma,
    assertLeaseOwnership: async () => {
      checks++;
      return true;
    },
  });

  assert.equal(checks, 1);
  assert.equal(f.scans(), 1);
  assert.equal(result.scanned, 0);
});

test("receipt scan stops when lease is lost", async () => {
  const f = receiptFixture();

  await assert.rejects(
    queueVerifiedPaymentReceipts({
      prisma: f.prisma,
      assertLeaseOwnership: async () => {
        throw new Error("LEASE_LOST");
      },
    }),
    /LEASE_LOST/
  );

  assert.equal(f.scans(), 0);
});

test("invalid ownership callbacks fail closed", async () => {
  await assert.rejects(
    queueDueSubscriptionReminders({
      prisma: reminderFixture().prisma,
      assertLeaseOwnership: null,
    }),
    /Invalid reminder scheduler configuration/
  );

  await assert.rejects(
    queueVerifiedPaymentReceipts({
      prisma: receiptFixture().prisma,
      assertLeaseOwnership: null,
    }),
    /Invalid receipt reconciler dependencies/
  );
});


test("reminder scan rejects false ownership before reading", async () => {
  const f = reminderFixture();

  await assert.rejects(
    queueDueSubscriptionReminders({
      prisma: f.prisma,
      assertLeaseOwnership: async () => false,
    }),
    /SUBSCRIPTION_NOTIFICATION_LEASE_LOST/
  );

  assert.equal(f.scans(), 0);
});

test("receipt scan rejects false ownership before reading", async () => {
  const f = receiptFixture();

  await assert.rejects(
    queueVerifiedPaymentReceipts({
      prisma: f.prisma,
      assertLeaseOwnership: async () => false,
    }),
    /SUBSCRIPTION_NOTIFICATION_LEASE_LOST/
  );

  assert.equal(f.scans(), 0);
});

test("missing ownership confirmation also stops preparation", async () => {
  const reminder = reminderFixture();
  const receipts = receiptFixture();

  await assert.rejects(
    queueDueSubscriptionReminders({
      prisma: reminder.prisma,
      assertLeaseOwnership: async () => undefined,
    }),
    /SUBSCRIPTION_NOTIFICATION_LEASE_LOST/
  );

  await assert.rejects(
    queueVerifiedPaymentReceipts({
      prisma: receipts.prisma,
      assertLeaseOwnership: async () => null,
    }),
    /SUBSCRIPTION_NOTIFICATION_LEASE_LOST/
  );

  assert.equal(reminder.scans(), 0);
  assert.equal(receipts.scans(), 0);
});
