"use strict";

const {
  calendarDate,
  paymentConfirmationDue,
} = require("./subscriptionEmailPolicy");

const {
  enqueueSubscriptionEmail,
} = require("./subscriptionEmailOutbox");

const {
  validEmail,
} = require("./subscriptionReminderEligibility");

async function queueVerifiedPaymentReceipts({
  prisma,
  pageSize = 100,
  maxPages = 100,
  appliedSince = null,
  assertLeaseOwnership = async () => true,
} = {}) {
  if (
    !prisma?.payment?.findMany ||
    !prisma?.paymentAttempt?.findFirst ||
    !prisma?.tenant?.findUnique ||
    !prisma?.user?.findMany ||
    !prisma?.subscriptionEmailDelivery ||
    typeof assertLeaseOwnership !== "function" ||
    (
      appliedSince !== null &&
      (
        !(appliedSince instanceof Date) ||
        !Number.isFinite(appliedSince.getTime())
      )
    ) ||
    !Number.isInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > 500 ||
    !Number.isInteger(maxPages) ||
    maxPages < 1 ||
    maxPages > 1000
  ) {
    throw new Error("Invalid receipt reconciler dependencies");
  }

  let cursor = null;
  let scanned = 0;
  let queued = 0;
  let skipped = 0;
  let finished = false;

  for (let page = 0; page < maxPages; page++) {
    if ((await assertLeaseOwnership()) !== true) {
      throw new Error("SUBSCRIPTION_NOTIFICATION_LEASE_LOST");
    }

    const payments = await prisma.payment.findMany({
      where: {
        status: "SUCCESS",
        provider: "FLUTTERWAVE",
        purpose: "SUBSCRIPTION_RENEWAL",
        ...(appliedSince ? {
          attempts: {
            some: {
              provider: "FLUTTERWAVE",
              status: "APPLIED",
              appliedAt: { gte: appliedSince },
            },
          },
        } : {}),
        ...(cursor ? { id: { gt: cursor } } : {}),
      },
      select: {
        id: true,
        reference: true,
        tenantId: true,
        amount: true,
        currency: true,
        planKey: true,
        renewalQueuedAfterTrial: true,
      },
      orderBy: { id: "asc" },
      take: pageSize,
    });

    if (!payments.length) {
      finished = true;
      break;
    }

    for (const payment of payments) {
      if ((await assertLeaseOwnership()) !== true) {
      throw new Error("SUBSCRIPTION_NOTIFICATION_LEASE_LOST");
    }
      scanned++;

      // Payment status alone is insufficient. The specific
      // checkout attempt must also be applied.
      const attempt = await prisma.paymentAttempt.findFirst({
        where: {
          paymentId: payment.id,
          provider: "FLUTTERWAVE",
          checkoutReference: payment.reference,
          status: "APPLIED",
          appliedAt: { not: null },
        },
        select: {
          paymentId: true,
          amount: true,
          currency: true,
          appliedAt: true,
        },
      });

      const due = paymentConfirmationDue({
        paymentReference: payment.reference,
        paymentStatus: "SUCCESS",
        attemptStatus: attempt ? "APPLIED" : null,
      });

      if (
        !due ||
        !payment.tenantId ||
        typeof payment.renewalQueuedAfterTrial !== "boolean" ||
        !Number.isSafeInteger(payment.amount) ||
        payment.amount <= 0 ||
        !attempt ||
        attempt.paymentId !== payment.id ||
        attempt.amount !== payment.amount ||
        attempt.currency !== payment.currency ||
        !(attempt.appliedAt instanceof Date) ||
        (
          appliedSince !== null &&
          attempt.appliedAt < appliedSince
        )
      ) {
        skipped++;
        continue;
      }

      const tenant = await prisma.tenant.findUnique({
        where: { id: payment.tenantId },
        select: {
          id: true,
          name: true,
          timezone: true,
          subscription: {
            select: {
              endDate: true,
            },
          },
        },
      });

      // A receipt needs an authoritative paid subscription.
      // Never manufacture an expiry date.
      if (!tenant?.subscription?.endDate) {
        skipped++;
        continue;
      }

      const owners = await prisma.user.findMany({
        where: {
          tenantId: payment.tenantId,
          role: "OWNER",
          isActive: true,
        },
        select: {
          id: true,
          email: true,
        },
        orderBy: [
          { createdAt: "asc" },
          { id: "asc" },
        ],
      });

      const owner = owners.find(user => validEmail(user.email));

      if (!owner) {
        skipped++;
        continue;
      }

      const expiryDate = calendarDate(
        tenant.subscription.endDate,
        tenant.timezone || "Africa/Kigali"
      ).key;

      if ((await assertLeaseOwnership()) !== true) {
      throw new Error("SUBSCRIPTION_NOTIFICATION_LEASE_LOST");
    }

      await enqueueSubscriptionEmail({
        prisma,
        tenantId: payment.tenantId,
        eventKey: due.dedupeKey,
        type: due.type,
        recipientEmail: owner.email,
        payload: {
          businessName: tenant.name,
          planName: payment.planKey || "STORVEX",
          amount: payment.amount,
          currency: payment.currency,
          paymentReference: payment.reference,
          expiryDate,
          queuedAfterTrial: payment.renewalQueuedAfterTrial,
        },
      });

      queued++;
    }

    cursor = payments[payments.length - 1].id;

    if (payments.length < pageSize) {
      finished = true;
      break;
    }
  }

  if (!finished) {
    throw new Error(
      "Receipt reconciliation page limit reached; scan incomplete"
    );
  }

  return { scanned, queued, skipped };
}

module.exports = {
  queueVerifiedPaymentReceipts,
};
