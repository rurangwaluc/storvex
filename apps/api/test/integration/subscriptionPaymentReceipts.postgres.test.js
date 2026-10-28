"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { PrismaClient } = require("@prisma/client");

const {
  finalizeVerifiedRenewalPayment,
} = require("../../src/modules/payments/verifiedPaymentFinalization");

const {
  queueVerifiedPaymentReceipts,
} = require("../../src/modules/notifications/subscriptionPaymentReceipts");

const {
  scopedEventKey,
  processOneSubscriptionEmail,
} = require("../../src/modules/notifications/subscriptionEmailOutbox");

const {
  createSubscriptionReceiptEligibility,
} = require("../../src/modules/notifications/subscriptionReceiptEligibility");

const raw = process.env.PAYMENT_CONCURRENCY_TEST_DATABASE_URL;
if (!raw || raw !== process.env.DATABASE_URL) {
  throw new Error("STOP: Test DB URLs must match.");
}

const url = new URL(raw);

if (
  !["postgres:", "postgresql:"].includes(url.protocol) ||
  !["localhost", "127.0.0.1"].includes(url.hostname) ||
  url.port !== "5432" ||
  url.pathname !== "/storvex_payment_test" ||
  process.env.NODE_ENV !== "test" ||
  process.env.FLUTTERWAVE_LIVE_ENABLED !== "false" ||
  process.env.STORVEX_SUBSCRIPTION_EMAIL_DELIVERY_ENABLED !== "false"
) {
  throw new Error("STOP: Unsafe integration environment.");
}

const prisma = new PrismaClient({
  datasources: { db: { url: raw } },
});

const tenantIds = [];

const plan = Object.freeze({
  planKey: "STARTER_MONTHLY",
  tierKey: "STARTER",
  cycleKey: "MONTHLY",
  staffLimit: 3,
  branchLimit: 1,
  price: 10000,
  currency: "RWF",
  days: 30,
  graceDays: 7,
  entitlements: {},
});

async function createFixture({ trial = false } = {}) {
  const suffix = crypto.randomUUID().replaceAll("-", "");
  const now = new Date();
  const endDate = new Date(now.getTime() + 5 * 86400000);

  const tenant = await prisma.tenant.create({
    data: {
      name: `STORVEX Receipt Test ${suffix}`,
      email: `tenant-${suffix}@example.invalid`,
      phone: `test-${suffix}`,
      status: "ACTIVE",
      timezone: "Africa/Kigali",
      countryCode: "RW",
      currencyCode: "RWF",
    },
  });

  tenantIds.push(tenant.id);

  const owner = await prisma.user.create({
    data: {
      tenantId: tenant.id,
      name: "Receipt Test Owner",
      email: `owner-${suffix}@example.invalid`,
      phone: `test-${suffix}`,
      password: "NOT_A_REAL_LOGIN_HASH",
      role: "OWNER",
      isActive: true,
    },
  });

  const subscription = await prisma.subscription.create({
    data: {
      tenantId: tenant.id,
      status: "ACTIVE",
      accessMode: trial ? "TRIAL" : "ACTIVE",
      planKey: trial ? "TRIAL" : plan.planKey,
      startDate: now,
      endDate,
      trialStartDate: trial ? now : null,
      trialEndDate: trial ? endDate : null,
      staffLimit: 1,
      branchLimit: 1,
    },
  });

  const payment = await prisma.payment.create({
    data: {
      tenantId: tenant.id,
      reference: `RENEW_${suffix}`,
      provider: "FLUTTERWAVE",
      purpose: "SUBSCRIPTION_RENEWAL",
      status: "PENDING",
      amount: plan.price,
      currency: plan.currency,
      planKey: plan.planKey,
      tierKey: plan.tierKey,
      cycleKey: plan.cycleKey,
      staffLimit: plan.staffLimit,
      branchLimit: plan.branchLimit,
      priceAmount: plan.price,
      entitlementSnapshot: {},
    },
  });

  const providerId = String(
    crypto.randomInt(100000000, 999999999)
  );

  const attempt = await prisma.paymentAttempt.create({
    data: {
      paymentId: payment.id,
      provider: "FLUTTERWAVE",
      checkoutReference: payment.reference,
      providerTransactionId: providerId,
      amount: payment.amount,
      currency: payment.currency,
      status: "VERIFIED",
      verifiedAt: new Date(),
      verificationDetails: {
        verificationSource: "FLUTTERWAVE_TRANSACTION_VERIFY",
        transactionId: Number(providerId),
        reference: payment.reference,
        amount: payment.amount,
        currency: payment.currency,
      },
    },
  });

  return { tenant, owner, subscription, payment, attempt };
}

async function activate(fixture) {
  return finalizeVerifiedRenewalPayment({
    prisma,
    payment: fixture.payment,
    attempt: fixture.attempt,
    loadTrustedPlan: async () => plan,
  });
}

async function receiptFor(fixture) {
  return prisma.subscriptionEmailDelivery.findUnique({
    where: {
      eventKey: scopedEventKey(
        fixture.tenant.id,
        `PAYMENT_CONFIRMED:${fixture.payment.reference}`
      ),
    },
  });
}

async function cleanup() {
  for (const tenantId of tenantIds) {
    const payments = await prisma.payment.findMany({
      where: { tenantId },
      select: { id: true },
    });

    await prisma.subscriptionEmailDelivery.deleteMany({
      where: { tenantId },
    });

    await prisma.paymentAttempt.deleteMany({
      where: {
        paymentId: { in: payments.map(p => p.id) },
      },
    });

    await prisma.payment.deleteMany({ where: { tenantId } });
    await prisma.subscription.deleteMany({ where: { tenantId } });
    await prisma.user.deleteMany({ where: { tenantId } });
    await prisma.tenant.delete({ where: { id: tenantId } });
  }
}

test(
  "real PostgreSQL: verified renewals create durable receipts once",
  { timeout: 60000 },
  async () => {
    try {
      const identity = await prisma.$queryRaw`
        SELECT current_database() AS name
      `;

      assert.equal(
        identity[0]?.name,
        "storvex_payment_test"
      );

      const normal = await createFixture();

      // No receipt for an unverified/unapplied payment.
      const before = await queueVerifiedPaymentReceipts({
        prisma,
      });

      assert.equal(await receiptFor(normal), null);
      console.log("PASS: Unapplied payment has no receipt.");

      const activation = await activate(normal);

      assert.equal(activation.applied, true);
      assert.equal(
        activation.activation.queuedAfterTrial,
        false
      );

      await queueVerifiedPaymentReceipts({ prisma });

      const receipt = await receiptFor(normal);

      assert.ok(receipt);
      assert.equal(receipt.status, "PENDING");
      assert.equal(receipt.type, "PAYMENT_CONFIRMED");
      assert.equal(
        receipt.recipientEmail,
        normal.owner.email
      );
      assert.equal(
        receipt.payload.paymentReference,
        normal.payment.reference
      );
      assert.equal(receipt.payload.amount, 10000);
      assert.equal(receipt.payload.currency, "RWF");
      assert.equal(
        receipt.payload.queuedAfterTrial,
        false
      );

      console.log(
        "PASS: Verified renewal creates authoritative receipt."
      );

      // The originally selected owner is no longer authorized.
      // The persisted receipt must be cancelled before sending.
      await prisma.user.update({
        where: { id: normal.owner.id },
        data: { isActive: false },
      });

      let unauthorizedSends = 0;

      const cancelledDelivery = await processOneSubscriptionEmail({
        prisma,
        checkReceiptEligibility:
          createSubscriptionReceiptEligibility({ prisma }),
        sendEmail: async () => {
          unauthorizedSends++;
          throw new Error("UNAUTHORIZED_PROVIDER_CALL");
        },
      });

      assert.equal(unauthorizedSends, 0);
      assert.equal(cancelledDelivery.cancelled, true);
      assert.equal(cancelledDelivery.sent, false);

      const cancelledReceipt = await receiptFor(normal);

      assert.equal(cancelledReceipt.status, "CANCELLED");
      assert.equal(cancelledReceipt.providerMessageId, null);

      console.log(
        "PASS: Inactive owner receipt cancelled without email."
      );

      await queueVerifiedPaymentReceipts({ prisma });

      const repeated = await receiptFor(normal);

      assert.equal(repeated.id, receipt.id);

      console.log(
        "PASS: Reconciliation replay does not duplicate receipt."
      );

      const trial = await createFixture({ trial: true });

      const trialActivation = await activate(trial);

      assert.equal(trialActivation.applied, true);
      assert.equal(
        trialActivation.activation.queuedAfterTrial,
        true
      );

      const recordedPayment = await prisma.payment.findUnique({
        where: { id: trial.payment.id },
      });

      assert.equal(recordedPayment.renewalQueuedAfterTrial, true);

      await prisma.subscription.update({
        where: { tenantId: trial.tenant.id },
        data: {
          accessMode: "ACTIVE",
          queuedRenewalReference: null,
        },
      });

      await queueVerifiedPaymentReceipts({ prisma });

      const trialReceipt = await receiptFor(trial);

      assert.ok(trialReceipt);
      assert.equal(
        trialReceipt.payload.queuedAfterTrial,
        true
      );
      assert.equal(
        trialReceipt.recipientEmail,
        trial.owner.email
      );

      console.log(
        "PASS: Trial-queued payment correctly identified."
      );

      assert.notEqual(receipt.eventKey, trialReceipt.eventKey);

      // A current, active owner remains eligible. This sender is
      // an injected fake; no provider SDK or network is involved.
      let authorizedSends = 0;

      const authorizedDelivery = await processOneSubscriptionEmail({
        prisma,
        checkReceiptEligibility:
          createSubscriptionReceiptEligibility({ prisma }),
        sendEmail: async email => {
          authorizedSends++;
          assert.equal(email.to, trial.owner.email);
          assert.equal(email.idempotencyKey.length, 64);

          return {
            sent: true,
            messageId: "FAKE_POSTGRESQL_AUTHORIZED_RECEIPT",
          };
        },
      });

      assert.equal(authorizedSends, 1);
      assert.equal(authorizedDelivery.sent, true);

      const sentTrialReceipt = await receiptFor(trial);

      assert.equal(sentTrialReceipt.status, "SENT");
      assert.equal(
        sentTrialReceipt.providerMessageId,
        "FAKE_POSTGRESQL_AUTHORIZED_RECEIPT"
      );
      assert.equal(
        sentTrialReceipt.payload.queuedAfterTrial,
        true
      );

      console.log(
        "PASS: Active owner receipt delivered using fake sender."
      );

      console.log(
        "PASS: Separate tenants have separate receipts."
      );

      const normalState = await prisma.payment.findUnique({
        where: { id: normal.payment.id },
      });
      const trialState = await prisma.payment.findUnique({
        where: { id: trial.payment.id },
      });

      assert.equal(normalState.status, "SUCCESS");
      assert.equal(trialState.status, "SUCCESS");

      console.log(
        "PASS: Receipt reconciliation preserves payment state."
      );

    } finally {
      try {
        await cleanup();
        console.log("PASS: Test fixtures cleaned.");
      } finally {
        await prisma.$disconnect();
      }
    }
  }
);
