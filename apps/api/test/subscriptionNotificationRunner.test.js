"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  runSubscriptionNotifications,
} = require("../src/modules/notifications/subscriptionNotificationRunner");

const now = new Date("2026-10-28T08:00:00Z");

function fixture() {
  const calls = [];

  const operations = {
    async queueReminders() {
      calls.push("reminders");
      return { scanned: 3, queued: 1 };
    },
    async queueReceipts() {
      calls.push("receipts");
      return { scanned: 2, queued: 1 };
    },
    async recover() {
      calls.push("recovery");
      return { recovered: 1 };
    },
    eligibilityFactory() {
      calls.push("eligibility");
      return async () => true;
    },
    receiptEligibilityFactory() {
      calls.push("receipt-eligibility");
      return async () => true;
    },
    senderFactory() {
      calls.push("sender");
      return async () => ({
        sent: true,
        messageId: "FAKE_ONLY",
      });
    },
    async processOne() {
      calls.push("process");
      return calls.filter(x => x === "process").length === 1
        ? { processed: true, sent: true }
        : { processed: false };
    },
  };

  const prisma = {
    tenant: {},
    payment: {},
    paymentAttempt: {},
    user: {},
    subscriptionEmailDelivery: {},
    subscriptionNotificationLease: {},
  };

  const leaseOperations = {
    async acquire() {
      return {
        acquired: true,
        token: "UNIT_TEST_TOKEN",
      };
    },
    async renew() {
      return true;
    },
    async release() {
      return true;
    },
  };

  return { calls, operations, prisma, leaseOperations };
}

test("runner is completely disabled by default", async () => {
  const f = fixture();

  const result = await runSubscriptionNotifications({
    ...f,
    now,
    env: {},
  });

  assert.equal(result.enabled, false);
  assert.equal(result.deliveryEnabled, false);
  assert.deepEqual(f.calls, []);
});

test("delivery gate alone cannot start work", async () => {
  const f = fixture();

  const result = await runSubscriptionNotifications({
    ...f,
    now,
    env: {
      STORVEX_SUBSCRIPTION_EMAIL_DELIVERY_ENABLED: "true",
    },
  });

  assert.equal(result.enabled, false);
  assert.deepEqual(f.calls, []);
});

test("preparation runs without contacting sender", async () => {
  const f = fixture();

  const result = await runSubscriptionNotifications({
    ...f,
    now,
    env: {
      STORVEX_SUBSCRIPTION_EMAIL_PREPARATION_ENABLED: "true",
      STORVEX_SUBSCRIPTION_EMAIL_RECEIPTS_SINCE: "2026-10-28T00:00:00.000Z",
      STORVEX_SUBSCRIPTION_EMAIL_DELIVERY_ENABLED: "false",
    },
  });

  assert.equal(result.enabled, true);
  assert.equal(result.deliveryEnabled, false);
  assert.equal(result.scannedReminders, 3);
  assert.equal(result.scannedPayments, 2);
  assert.equal(result.recovered, 1);
  assert.equal(result.sent, 0);

  assert.deepEqual(f.calls, [
    "reminders",
    "receipts",
    "recovery",
  ]);
});

test("explicit double opt-in permits bounded delivery", async () => {
  const f = fixture();

  const result = await runSubscriptionNotifications({
    ...f,
    now,
    maxDeliveries: 2,
    env: {
      STORVEX_SUBSCRIPTION_EMAIL_PREPARATION_ENABLED: "true",
      STORVEX_SUBSCRIPTION_EMAIL_RECEIPTS_SINCE: "2026-10-28T00:00:00.000Z",
      STORVEX_SUBSCRIPTION_EMAIL_DELIVERY_ENABLED: "true",
    },
  });

  assert.equal(result.deliveryEnabled, true);
  assert.equal(result.processed, 1);
  assert.equal(result.sent, 1);
  assert.equal(
    f.calls.filter(x => x === "process").length,
    2
  );
});

test("invalid delivery limits are rejected", async () => {
  const f = fixture();

  await assert.rejects(
    runSubscriptionNotifications({
      ...f,
      now,
      maxDeliveries: 101,
    }),
    /Invalid notification runner configuration/
  );
});

test("enabled preparation requires database dependencies", async () => {
  const f = fixture();

  await assert.rejects(
    runSubscriptionNotifications({
      ...f,
      prisma: {},
      now,
      env: {
        STORVEX_SUBSCRIPTION_EMAIL_PREPARATION_ENABLED: "true",
      STORVEX_SUBSCRIPTION_EMAIL_RECEIPTS_SINCE: "2026-10-28T00:00:00.000Z",
      },
    }),
    /Notification runner database required/
  );
});


test("historical receipts require an explicit cutoff", async () => {
  const f = fixture();

  await assert.rejects(
    runSubscriptionNotifications({
      ...f,
      now,
      env: {
        STORVEX_SUBSCRIPTION_EMAIL_PREPARATION_ENABLED: "true",
      },
    }),
    /Receipt start date required/
  );

  assert.deepEqual(f.calls, []);
});

test("future receipt cutoff is rejected", async () => {
  const f = fixture();

  await assert.rejects(
    runSubscriptionNotifications({
      ...f,
      now,
      env: {
        STORVEX_SUBSCRIPTION_EMAIL_PREPARATION_ENABLED: "true",
        STORVEX_SUBSCRIPTION_EMAIL_RECEIPTS_SINCE:
          "2026-10-29T00:00:00.000Z",
      },
    }),
    /Invalid receipt start date/
  );

  assert.deepEqual(f.calls, []);
});


test("competing runner skips preparation and delivery", async () => {
  const f = fixture();

  const result = await runSubscriptionNotifications({
    ...f,
    now,
    env: {
      STORVEX_SUBSCRIPTION_EMAIL_PREPARATION_ENABLED: "true",
      STORVEX_SUBSCRIPTION_EMAIL_DELIVERY_ENABLED: "true",
      STORVEX_SUBSCRIPTION_EMAIL_RECEIPTS_SINCE:
        "2026-10-28T00:00:00.000Z",
    },
    leaseOperations: {
      ...f.leaseOperations,
      async acquire() {
        return { acquired: false, token: null };
      },
    },
  });

  assert.equal(result.skipped, true);
  assert.equal(result.reason, "LEASE_BUSY");
  assert.equal(result.processed, 0);
  assert.deepEqual(f.calls, []);
});

test("lost ownership prevents preparation", async () => {
  const f = fixture();
  let releases = 0;

  await assert.rejects(
    runSubscriptionNotifications({
      ...f,
      now,
      env: {
        STORVEX_SUBSCRIPTION_EMAIL_PREPARATION_ENABLED: "true",
        STORVEX_SUBSCRIPTION_EMAIL_RECEIPTS_SINCE:
          "2026-10-28T00:00:00.000Z",
      },
      leaseOperations: {
        ...f.leaseOperations,
        async renew() {
          return false;
        },
        async release() {
          releases++;
          return true;
        },
      },
    }),
    /SUBSCRIPTION_NOTIFICATION_LEASE_LOST/
  );

  assert.equal(releases, 1);
  assert.deepEqual(f.calls, []);
});

test("ownership loss after reminders prevents receipts", async () => {
  const f = fixture();
  let renewals = 0;
  let releases = 0;

  await assert.rejects(
    runSubscriptionNotifications({
      ...f,
      now,
      env: {
        STORVEX_SUBSCRIPTION_EMAIL_PREPARATION_ENABLED: "true",
        STORVEX_SUBSCRIPTION_EMAIL_RECEIPTS_SINCE:
          "2026-10-28T00:00:00.000Z",
      },
      leaseOperations: {
        ...f.leaseOperations,
        async renew() {
          renewals++;
          return renewals === 1;
        },
        async release() {
          releases++;
          return true;
        },
      },
    }),
    /SUBSCRIPTION_NOTIFICATION_LEASE_LOST/
  );

  assert.equal(releases, 1);
  assert.deepEqual(f.calls, ["reminders"]);
});

test("successful preparation releases lease", async () => {
  const f = fixture();
  let releases = 0;

  const result = await runSubscriptionNotifications({
    ...f,
    now,
    env: {
      STORVEX_SUBSCRIPTION_EMAIL_PREPARATION_ENABLED: "true",
      STORVEX_SUBSCRIPTION_EMAIL_RECEIPTS_SINCE:
        "2026-10-28T00:00:00.000Z",
    },
    leaseOperations: {
      ...f.leaseOperations,
      async release() {
        releases++;
        return true;
      },
    },
  });

  assert.equal(result.enabled, true);
  assert.equal(releases, 1);
  assert.deepEqual(f.calls, [
    "reminders",
    "receipts",
    "recovery",
  ]);
});

test("failed lease release blocks delivery", async () => {
  const f = fixture();

  await assert.rejects(
    runSubscriptionNotifications({
      ...f,
      now,
      env: {
        STORVEX_SUBSCRIPTION_EMAIL_PREPARATION_ENABLED: "true",
        STORVEX_SUBSCRIPTION_EMAIL_DELIVERY_ENABLED: "true",
        STORVEX_SUBSCRIPTION_EMAIL_RECEIPTS_SINCE:
          "2026-10-28T00:00:00.000Z",
      },
      leaseOperations: {
        ...f.leaseOperations,
        async release() {
          return false;
        },
      },
    }),
    /SUBSCRIPTION_NOTIFICATION_LEASE_LOST/
  );

  assert.equal(f.calls.includes("process"), false);
});

test("preparation failure still releases ownership", async () => {
  const f = fixture();
  let releases = 0;

  await assert.rejects(
    runSubscriptionNotifications({
      ...f,
      now,
      env: {
        STORVEX_SUBSCRIPTION_EMAIL_PREPARATION_ENABLED: "true",
        STORVEX_SUBSCRIPTION_EMAIL_RECEIPTS_SINCE:
          "2026-10-28T00:00:00.000Z",
      },
      operations: {
        ...f.operations,
        async queueReminders() {
          throw new Error("TEST_PREPARATION_FAILURE");
        },
      },
      leaseOperations: {
        ...f.leaseOperations,
        async release() {
          releases++;
          return true;
        },
      },
    }),
    /TEST_PREPARATION_FAILURE/
  );

  assert.equal(releases, 1);
  assert.deepEqual(f.calls, []);
});
