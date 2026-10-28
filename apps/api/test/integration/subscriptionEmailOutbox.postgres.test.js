"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { PrismaClient } = require("@prisma/client");

const {
  enqueueSubscriptionEmail,
  claimOneEmail,
  processOneSubscriptionEmail,
  scopedEventKey,
} = require(
  "../../src/modules/notifications/subscriptionEmailOutbox"
);

test(
  "isolated PostgreSQL email outbox: tenant isolation, claims and retries",
  { timeout: 60000 },
  async () => {
    const url = new URL(process.env.DATABASE_URL || "");

    assert.ok(
      ["postgres:", "postgresql:"].includes(url.protocol)
    );
    assert.ok(
      ["127.0.0.1", "localhost"].includes(url.hostname)
    );
    assert.equal(url.port, "5432");
    assert.equal(url.pathname, "/storvex_payment_test");
    assert.equal(process.env.FLUTTERWAVE_LIVE_ENABLED, "false");
    assert.equal(
      process.env.STORVEX_SUBSCRIPTION_EMAIL_DELIVERY_ENABLED,
      "false"
    );

    const prisma = new PrismaClient();
    const ids = [];
    const suffix = randomUUID().replace(/-/g, "").slice(0, 16);
    const now = new Date();

    const reminder = {
      businessName: "Integration Test Boutique",
      planName: "Starter",
      expiryDate: "2026-11-05",
    };

    async function createTenant(label) {
      const tenant = await prisma.tenant.create({
        data: {
          name: `Subscription Email Test ${label} ${suffix}`,
          email: `${label}-${suffix}@example.invalid`,
          phone: `test-${suffix}`,
        },
      });
      ids.push(tenant.id);
      return tenant;
    }

    try {
      const identity = await prisma.$queryRaw`
        SELECT current_database() AS name
      `;

      assert.equal(
        identity[0]?.name,
        "storvex_payment_test"
      );

      const a = await createTenant("a");
      const b = await createTenant("b");

      console.log("PASS: Two isolated test tenants created.");

      const logicalKey =
        "EXPIRY_REMINDER_5_DAYS:2026-11-05";

      const first = await enqueueSubscriptionEmail({
        prisma,
        tenantId: a.id,
        eventKey: logicalKey,
        type: "EXPIRY_REMINDER_5_DAYS",
        recipientEmail: `a-${suffix}@example.invalid`,
        payload: reminder,
      });

      const second = await enqueueSubscriptionEmail({
        prisma,
        tenantId: b.id,
        eventKey: logicalKey,
        type: "EXPIRY_REMINDER_5_DAYS",
        recipientEmail: `b-${suffix}@example.invalid`,
        payload: reminder,
      });

      assert.notEqual(first.id, second.id);
      assert.equal(
        first.eventKey,
        scopedEventKey(a.id, logicalKey)
      );
      assert.equal(
        second.eventKey,
        scopedEventKey(b.id, logicalKey)
      );

      console.log(
        "PASS: Identical reminder dates remain tenant-isolated."
      );

      const duplicate = await enqueueSubscriptionEmail({
        prisma,
        tenantId: a.id,
        eventKey: logicalKey,
        type: "EXPIRY_REMINDER_5_DAYS",
        recipientEmail: `a-${suffix}@example.invalid`,
        payload: reminder,
      });

      assert.equal(duplicate.id, first.id);

      await assert.rejects(
        enqueueSubscriptionEmail({
          prisma,
          tenantId: a.id,
          eventKey: logicalKey,
          type: "EXPIRY_REMINDER_5_DAYS",
          recipientEmail: `wrong-${suffix}@example.invalid`,
          payload: reminder,
        }),
        /identity conflict/
      );

      console.log(
        "PASS: Unique constraints reject duplicates and recipient changes."
      );

      // Remove reminder jobs before testing independent worker cases.
      await prisma.subscriptionEmailDelivery.deleteMany({
        where: { tenantId: { in: ids } },
      });

      const paymentJob = await enqueueSubscriptionEmail({
        prisma,
        tenantId: a.id,
        eventKey: `PAYMENT_CONFIRMED:RENEW_${suffix}`,
        type: "PAYMENT_CONFIRMED",
        recipientEmail: `a-${suffix}@example.invalid`,
        payload: {
          businessName: "Integration Test Boutique",
          planName: "Starter",
          amount: 10000,
          currency: "RWF",
          paymentReference: `RENEW_${suffix}`,
          expiryDate: "2026-11-28",
        },
      });

      // The database assigns nextAttemptAt when the job is
      // inserted. Use the database clock after insertion,
      // rather than an earlier JavaScript timestamp.
      const databaseClock = await prisma.$queryRaw`
        SELECT CURRENT_TIMESTAMP AS now
      `;
      const claimNow = databaseClock[0].now;

      const claims = await Promise.all(
        Array.from({ length: 5 }, () =>
          claimOneEmail({ prisma, now: claimNow })
        )
      );

      const successful = claims.filter(Boolean);

      assert.equal(successful.length, 1);
      assert.equal(successful[0].id, paymentJob.id);

      console.log(
        "PASS: Five competing claims yield one worker owner."
      );

      await prisma.subscriptionEmailDelivery.deleteMany({
        where: { tenantId: { in: ids } },
      });

      await enqueueSubscriptionEmail({
        prisma,
        tenantId: a.id,
        eventKey: `PAYMENT_CONFIRMED:RENEW_retry_${suffix}`,
        type: "PAYMENT_CONFIRMED",
        recipientEmail: `a-${suffix}@example.invalid`,
        payload: {
          businessName: "Integration Test Boutique",
          planName: "Starter",
          amount: 28500,
          currency: "RWF",
          paymentReference: `RENEW_retry_${suffix}`,
          expiryDate: "2027-01-28",
        },
      });

      // The retry job was inserted after the original
      // test timestamp. Read the database clock again.
      const retryClock = await prisma.$queryRaw`
        SELECT CURRENT_TIMESTAMP AS now
      `;
      const retryNow = retryClock[0].now;

      let sendCalls = 0;

      const failure = await processOneSubscriptionEmail({
        prisma,
        now: retryNow,
        checkReceiptEligibility: async args => {
          assert.equal(args.tenantId, a.id);
          assert.equal(
            args.recipientEmail,
            `a-${suffix}@example.invalid`
          );
          assert.equal(
            args.paymentReference,
            `RENEW_retry_${suffix}`
          );
          return true;
        },
        sendEmail: async () => {
          sendCalls++;
          return {
            sent: false,
            reason: "SIMULATED_PROVIDER_FAILURE",
          };
        },
      });

      assert.equal(failure.processed, true);
      assert.equal(failure.sent, false);
      assert.equal(failure.retryable, true);
      assert.equal(sendCalls, 1);

      const retryJob =
        await prisma.subscriptionEmailDelivery.findFirst({
          where: { tenantId: a.id },
        });

      assert.equal(retryJob.status, "RETRY");
      assert.equal(retryJob.attempts, 1);
      assert.ok(retryJob.nextAttemptAt > retryNow);

      console.log(
        "PASS: Failed fake delivery persists retry state."
      );

      const success = await processOneSubscriptionEmail({
        prisma,
        now: new Date(retryNow.getTime() + 61000),
        checkReceiptEligibility: async args => {
          assert.equal(args.tenantId, a.id);
          assert.equal(
            args.paymentReference,
            `RENEW_retry_${suffix}`
          );
          return true;
        },
        sendEmail: async email => {
          sendCalls++;
          assert.match(email.text, /28,500 RWF/);
          assert.equal(email.idempotencyKey.length, 64);
          return {
            sent: true,
            messageId: "FAKE-RESEND-TEST-RECEIPT",
          };
        },
      });

      assert.equal(success.sent, true);
      assert.equal(sendCalls, 2);

      const sent =
        await prisma.subscriptionEmailDelivery.findUnique({
          where: { id: retryJob.id },
        });

      assert.equal(sent.status, "SENT");
      assert.equal(sent.attempts, 2);
      assert.equal(
        sent.providerMessageId,
        "FAKE-RESEND-TEST-RECEIPT"
      );

      console.log(
        "PASS: Retry succeeds and stores fake provider message ID."
      );

      const next = await processOneSubscriptionEmail({
        prisma,
        now: new Date(retryNow.getTime() + 62000),
        sendEmail: async () => {
          throw new Error("Duplicate delivery");
        },
      });

      assert.equal(next.processed, false);

      console.log(
        "PASS: Sent receipt is not delivered again."
      );

      await prisma.subscriptionEmailDelivery.deleteMany({
        where: { tenantId: { in: ids } },
      });

      await enqueueSubscriptionEmail({
        prisma,
        tenantId: b.id,
        eventKey: logicalKey,
        type: "EXPIRY_REMINDER_5_DAYS",
        recipientEmail: `b-${suffix}@example.invalid`,
        payload: reminder,
      });

      // Read the database clock after inserting the final
      // reminder. Its nextAttemptAt was assigned on insertion.
      const reminderClock = await prisma.$queryRaw`
        SELECT CURRENT_TIMESTAMP AS now
      `;
      const reminderNow = reminderClock[0].now;

      let staleEmailSent = false;

      const cancelled = await processOneSubscriptionEmail({
        prisma,
        now: reminderNow,
        checkReminderEligibility: async () => false,
        sendEmail: async () => {
          staleEmailSent = true;
          return {
            sent: true,
            messageId: "SHOULD-NOT-EXIST",
          };
        },
      });

      assert.equal(cancelled.cancelled, true);
      assert.equal(staleEmailSent, false);

      const cancelledJob =
        await prisma.subscriptionEmailDelivery.findFirst({
          where: { tenantId: b.id },
        });

      assert.equal(cancelledJob.status, "CANCELLED");

      console.log(
        "PASS: Ineligible reminder cancelled without sending."
      );

    } finally {
      await prisma.subscriptionEmailDelivery.deleteMany({
        where: { tenantId: { in: ids } },
      });

      if (ids.length) {
        await prisma.tenant.deleteMany({
          where: { id: { in: ids } },
        });
      }

      await prisma.$disconnect();

      console.log(
        "PASS: Temporary email and tenant fixtures cleaned."
      );
    }
  }
);
