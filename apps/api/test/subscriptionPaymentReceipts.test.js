"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  queueVerifiedPaymentReceipts,
} = require("../src/modules/notifications/subscriptionPaymentReceipts");

function fixture({
  paymentStatus = "SUCCESS",
  attemptStatus = "APPLIED",
  attemptAmount = 10000,
  activeOwner = true,
  queuedAfterTrial = false,
  activationHistory = queuedAfterTrial,
  count = 1,
} = {}) {
  const jobs = new Map();

  const payments = Array.from({ length: count }, (_, i) => ({
    id: `payment-${i + 1}`,
    reference: `RENEW_testpayment${i + 1}`,
    tenantId: "tenant1",
    amount: 10000,
    currency: "RWF",
    planKey: "STARTER",
    status: paymentStatus,
    renewalQueuedAfterTrial: activationHistory,
  }));

  const prisma = {
    payment: {
      async findMany({ where, take }) {
        return payments
          .filter(p =>
            p.status === where.status &&
            (!where.id || p.id > where.id.gt)
          )
          .slice(0, take);
      },
    },
    paymentAttempt: {
      async findFirst({ where }) {
        if (attemptStatus !== where.status) return null;
        return {
          paymentId: where.paymentId,
          amount: attemptAmount,
          currency: "RWF",
          appliedAt: new Date("2026-10-28T06:00:00Z"),
        };
      },
    },
    tenant: {
      async findUnique() {
        return {
          id: "tenant1",
          name: "Example Boutique",
          timezone: "Africa/Kigali",
          subscription: {
            endDate: new Date("2026-11-28T10:00:00Z"),
            accessMode: queuedAfterTrial ? "TRIAL" : "ACTIVE",
            trialEndDate: queuedAfterTrial
              ? new Date("2026-11-01T10:00:00Z")
              : null,
            queuedRenewalReference: queuedAfterTrial
              ? "RENEW_testpayment1"
              : null,
          },
        };
      },
    },
    user: {
      async findMany({ where }) {
        assert.equal(where.role, "OWNER");
        assert.equal(where.isActive, true);
        return activeOwner
          ? [{ id: "owner1", email: "owner@example.com" }]
          : [];
      },
    },
    subscriptionEmailDelivery: {
      async create({ data }) {
        if (jobs.has(data.eventKey)) {
          const error = new Error("duplicate");
          error.code = "P2002";
          throw error;
        }

        const job = { id: String(jobs.size + 1), ...data };
        jobs.set(job.eventKey, job);
        return job;
      },
      async findUnique({ where }) {
        return jobs.get(where.eventKey) || null;
      },
    },
  };

  return { prisma, jobs };
}

test("verified applied payment creates a receipt job", async () => {
  const f = fixture();

  const result = await queueVerifiedPaymentReceipts(f);

  assert.equal(result.scanned, 1);
  assert.equal(result.queued, 1);
  assert.equal(f.jobs.size, 1);

  const [job] = f.jobs.values();
  assert.equal(job.type, "PAYMENT_CONFIRMED");
  assert.equal(job.payload.amount, 10000);
  assert.equal(job.payload.expiryDate, "2026-11-28");
  // The current expiry date is not represented as a
  // historical purchase-specific expiry in receipt text.
  assert.equal(job.recipientEmail, "owner@example.com");
});

test("repeated reconciliation does not duplicate receipts", async () => {
  const f = fixture();

  await queueVerifiedPaymentReceipts(f);
  await queueVerifiedPaymentReceipts(f);

  assert.equal(f.jobs.size, 1);
});

test("unapplied attempts cannot produce receipts", async () => {
  const f = fixture({ attemptStatus: "VERIFIED" });

  const result = await queueVerifiedPaymentReceipts(f);

  assert.equal(result.queued, 0);
  assert.equal(f.jobs.size, 0);
});

test("payment amount mismatch blocks receipt generation", async () => {
  const f = fixture({ attemptAmount: 9999 });

  const result = await queueVerifiedPaymentReceipts(f);

  assert.equal(result.queued, 0);
});

test("inactive owners are never selected", async () => {
  const f = fixture({ activeOwner: false });

  const result = await queueVerifiedPaymentReceipts(f);

  assert.equal(result.queued, 0);
});

test("paid renewal queued after trial is identified", async () => {
  const f = fixture({ queuedAfterTrial: true });

  await queueVerifiedPaymentReceipts(f);

  const [job] = f.jobs.values();
  assert.equal(job.payload.queuedAfterTrial, true);
});

test("multiple verified payments have distinct receipts", async () => {
  const f = fixture({ count: 3 });

  const result = await queueVerifiedPaymentReceipts({
    ...f,
    pageSize: 2,
  });

  assert.equal(result.queued, 3);
  assert.equal(f.jobs.size, 3);
});

test("invalid reconciliation dependencies fail closed", async () => {
  await assert.rejects(
    queueVerifiedPaymentReceipts({ prisma: {} }),
    /Invalid receipt reconciler dependencies/
  );
});


test("old applied payments are excluded by receipt cutoff", async () => {
  const f = fixture();

  const result = await queueVerifiedPaymentReceipts({
    ...f,
    appliedSince: new Date("2026-10-29T00:00:00Z"),
  });

  assert.equal(result.queued, 0);
  assert.equal(f.jobs.size, 0);
});

test("recent applied payments remain eligible after cutoff", async () => {
  const f = fixture();

  const result = await queueVerifiedPaymentReceipts({
    ...f,
    appliedSince: new Date("2026-10-28T00:00:00Z"),
  });

  assert.equal(result.queued, 1);
  assert.equal(f.jobs.size, 1);
});


test("unknown payment activation history is never guessed", async () => {
  const f = fixture({ activationHistory: null });

  const result = await queueVerifiedPaymentReceipts(f);

  assert.equal(result.queued, 0);
  assert.equal(result.skipped, 1);
  assert.equal(f.jobs.size, 0);
});

test("trial purchase remains queued after subscription becomes active", async () => {
  const f = fixture({
    queuedAfterTrial: false,
    activationHistory: true,
  });

  const result = await queueVerifiedPaymentReceipts(f);

  assert.equal(result.queued, 1);

  const [job] = f.jobs.values();

  assert.equal(job.payload.queuedAfterTrial, true);
});

test("payment history overrides outdated trial subscription state", async () => {
  const f = fixture({
    queuedAfterTrial: true,
    activationHistory: false,
  });

  await queueVerifiedPaymentReceipts(f);

  const [job] = f.jobs.values();

  assert.equal(job.payload.queuedAfterTrial, false);
});
