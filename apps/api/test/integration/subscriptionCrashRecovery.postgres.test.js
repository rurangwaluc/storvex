"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { PrismaClient } = require("@prisma/client");

const {
  LEASE_MS,
  enqueueSubscriptionEmail,
  claimOneEmail,
  recoverExpiredSendingEmails,
} = require(
  "../../src/modules/notifications/subscriptionEmailOutbox"
);

test(
  "PostgreSQL crash recovery quarantines expired sends",
  { timeout: 60000 },
  async () => {
    const url = new URL(process.env.DATABASE_URL || "");

    assert.ok(
      ["postgres:", "postgresql:"].includes(url.protocol)
    );
    assert.ok(
      ["localhost", "127.0.0.1"].includes(url.hostname)
    );
    assert.equal(url.port, "5432");
    assert.equal(url.pathname, "/storvex_payment_test");
    assert.equal(process.env.NODE_ENV, "test");
    assert.equal(
      process.env.STORVEX_SUBSCRIPTION_EMAIL_DELIVERY_ENABLED,
      "false"
    );
    assert.equal(
      process.env.FLUTTERWAVE_LIVE_ENABLED,
      "false"
    );

    const prisma = new PrismaClient();
    const suffix = randomUUID().replaceAll("-", "");
    let tenantId = null;

    try {
      const identity = await prisma.$queryRaw`
        SELECT current_database() AS name
      `;

      assert.equal(
        identity[0].name,
        "storvex_payment_test"
      );

      const tenant = await prisma.tenant.create({
        data: {
          name: `Crash Recovery Test ${suffix}`,
          email: `crash-${suffix}@example.invalid`,
          phone: `test-${suffix}`,
        },
      });

      tenantId = tenant.id;

      const job = await enqueueSubscriptionEmail({
        prisma,
        tenantId,
        eventKey: `PAYMENT_CONFIRMED:RENEW_${suffix}`,
        type: "PAYMENT_CONFIRMED",
        recipientEmail: `owner-${suffix}@example.invalid`,
        payload: {
          businessName: tenant.name,
          planName: "Starter",
          amount: 10000,
          currency: "RWF",
          paymentReference: `RENEW_${suffix}`,
        },
      });

      const clock = await prisma.$queryRaw`
        SELECT CURRENT_TIMESTAMP AS now
      `;

      const claimNow = clock[0].now;

      const claimed = await claimOneEmail({
        prisma,
        now: claimNow,
      });

      assert.equal(claimed?.id, job.id);
      assert.equal(claimed.status, "SENDING");

      console.log("PASS: Worker claims pending email.");

      const afterLease = new Date(
        claimNow.getTime() + LEASE_MS + 1000
      );

      const reclaimed = await claimOneEmail({
        prisma,
        now: afterLease,
      });

      assert.equal(reclaimed, null);

      console.log(
        "PASS: Expired SENDING job cannot be resent."
      );

      const recovery = await recoverExpiredSendingEmails({
        prisma,
        now: afterLease,
      });

      assert.equal(recovery.recovered, 1);

      const saved =
        await prisma.subscriptionEmailDelivery.findUnique({
          where: { id: job.id },
        });

      assert.equal(saved.status, "UNCERTAIN");
      assert.equal(saved.leaseUntil, null);
      assert.equal(saved.attempts, 1);
      assert.equal(saved.providerMessageId, null);

      console.log(
        "PASS: Expired worker lease becomes UNCERTAIN."
      );

      const repeated = await recoverExpiredSendingEmails({
        prisma,
        now: afterLease,
      });

      assert.equal(repeated.recovered, 0);

      const afterRecovery = await claimOneEmail({
        prisma,
        now: afterLease,
      });

      assert.equal(afterRecovery, null);

      console.log(
        "PASS: Recovery is idempotent; no automatic resend."
      );

      const final = await prisma.subscriptionEmailDelivery.findUnique({
        where: { id: job.id },
      });

      assert.equal(final.status, "UNCERTAIN");
      assert.equal(final.attempts, 1);

      console.log(
        "PASS: Provider outcome remains explicitly unknown."
      );

    } finally {
      try {
        if (tenantId) {
          await prisma.subscriptionEmailDelivery.deleteMany({
            where: { tenantId },
          });

          await prisma.tenant.delete({
            where: { id: tenantId },
          });
        }

        console.log("PASS: Temporary fixtures cleaned.");
      } finally {
        await prisma.$disconnect();
      }
    }
  }
);
