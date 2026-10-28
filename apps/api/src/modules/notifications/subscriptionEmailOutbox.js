"use strict";

const crypto = require("node:crypto");

const MAX_ATTEMPTS = 5;
const LEASE_MS = 120000;

function requireKey(value) {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9:_-]{8,200}$/.test(value)
  ) {
    throw new Error("Invalid email event key");
  }
  return value;
}

// Stable, globally unique identity for a tenant-owned event.
// A reminder on the same date for another tenant is a different job.
function scopedEventKey(tenantId, eventKey) {
  if (
    typeof tenantId !== "string" ||
    !tenantId.trim() ||
    tenantId.length > 128
  ) {
    throw new Error("Invalid email tenant");
  }

  requireKey(eventKey);

  return "submail:" + crypto
    .createHash("sha256")
    .update(JSON.stringify([tenantId, eventKey]))
    .digest("hex");
}

function requireEmail(value) {
  if (
    typeof value !== "string" ||
    value.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
  ) {
    throw new Error("Invalid email recipient");
  }
  return value;
}

function retryDelay(attempts) {
  return Math.min(
    3600000,
    60000 * Math.pow(2, Math.max(0, attempts - 1))
  );
}

async function enqueueSubscriptionEmail({
  prisma,
  tenantId,
  eventKey,
  type,
  recipientEmail,
  payload,
}) {
  if (
    !prisma?.subscriptionEmailDelivery ||
    typeof tenantId !== "string" ||
    !tenantId.trim() ||
    typeof type !== "string" ||
    !type.trim() ||
    !payload ||
    typeof payload !== "object" ||
    Array.isArray(payload)
  ) {
    throw new Error("Invalid subscription email job");
  }

  const storedEventKey = scopedEventKey(
    tenantId,
    eventKey
  );
  requireEmail(recipientEmail);

  try {
    return await prisma.subscriptionEmailDelivery.create({
      data: {
        tenantId,
        eventKey: storedEventKey,
        type,
        recipientEmail,
        payload,
        status: "PENDING",
      },
    });
  } catch (error) {
    if (error?.code !== "P2002") throw error;

    // Duplicate unique event means the job already exists.
    // Never overwrite a job that another worker may be sending.
    const existing =
      await prisma.subscriptionEmailDelivery.findUnique({
        where: { eventKey: storedEventKey },
      });

    if (!existing) throw error;

    if (
      existing.eventKey !== storedEventKey ||
      existing.tenantId !== tenantId ||
      existing.type !== type ||
      existing.recipientEmail !== recipientEmail
    ) {
      throw new Error("Email event identity conflict");
    }

    return existing;
  }
}

async function claimOneEmail({ prisma, now = new Date() }) {
  const candidates =
    await prisma.subscriptionEmailDelivery.findMany({
      where: {
        attempts: { lt: MAX_ATTEMPTS },
        OR: [
          {
            status: "PENDING",
            nextAttemptAt: { lte: now },
          },
          {
            status: "RETRY",
            nextAttemptAt: { lte: now },
          },
        ],
      },
      orderBy: [
        { nextAttemptAt: "asc" },
        { createdAt: "asc" },
      ],
      take: 10,
    });

  for (const job of candidates) {
    const leaseUntil = new Date(now.getTime() + LEASE_MS);

    // Conditional claim allows only one competing worker
    // to take this exact job version.
    const claimed =
      await prisma.subscriptionEmailDelivery.updateMany({
        where: {
          id: job.id,
          status: job.status,
          attempts: job.attempts,
          updatedAt: job.updatedAt,
        },
        data: {
          status: "SENDING",
          attempts: { increment: 1 },
          leaseUntil,
        },
      });

    if (claimed.count !== 1) continue;

    return {
      ...job,
      status: "SENDING",
      attempts: job.attempts + 1,
      leaseUntil,
    };
  }

  return null;
}

// A worker may terminate after Resend accepted an email,
// but before its result was persisted. An expired SENDING
// lease is therefore an unknown outcome, NOT a safe retry.
async function recoverExpiredSendingEmails({
  prisma,
  now = new Date(),
  limit = 100,
} = {}) {
  if (
    !prisma?.subscriptionEmailDelivery?.findMany ||
    !prisma?.subscriptionEmailDelivery?.updateMany ||
    !(now instanceof Date) ||
    !Number.isFinite(now.getTime()) ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 500
  ) {
    throw new Error("Invalid email recovery configuration");
  }

  const jobs = await prisma.subscriptionEmailDelivery.findMany({
    where: {
      status: "SENDING",
      leaseUntil: { lt: now },
    },
    select: {
      id: true,
      status: true,
      attempts: true,
      leaseUntil: true,
      updatedAt: true,
    },
    orderBy: { leaseUntil: "asc" },
    take: limit,
  });

  let recovered = 0;

  for (const job of jobs) {
    if (
      job.status !== "SENDING" ||
      !(job.leaseUntil instanceof Date) ||
      job.leaseUntil >= now
    ) {
      continue;
    }

    // Exact lease identity prevents recovery from overwriting
    // a job that another transaction has already changed.
    const changed = await prisma.subscriptionEmailDelivery.updateMany({
      where: {
        id: job.id,
        status: "SENDING",
        attempts: job.attempts,
        leaseUntil: job.leaseUntil,
        updatedAt: job.updatedAt,
      },
      data: {
        status: "UNCERTAIN",
        leaseUntil: null,
        lastError: "WORKER_LEASE_EXPIRED_OUTCOME_UNKNOWN",
      },
    });

    recovered += changed.count === 1 ? 1 : 0;
  }

  return {
    examined: jobs.length,
    recovered,
    mayHaveMore: jobs.length === limit,
  };
}

async function processOneSubscriptionEmail({
  prisma,
  sendEmail,
  checkReminderEligibility,
  checkReceiptEligibility,
  now = new Date(),
}) {
  if (
    !prisma?.subscriptionEmailDelivery ||
    typeof sendEmail !== "function"
  ) {
    throw new Error("Outbox dependencies required");
  }

  const job = await claimOneEmail({ prisma, now });
  if (!job) return { processed: false };

  const {
    buildSubscriptionEmail,
  } = require("./subscriptionEmailTemplates");

  // Use one stable provider-side idempotency identity
  // across retries of the same event.
  const idempotencyKey = crypto
    .createHash("sha256")
    .update(job.eventKey)
    .digest("hex");

  try {
    if (
      job.type === "EXPIRY_REMINDER_5_DAYS" ||
      job.type === "EXPIRY_REMINDER_1_DAY" ||
      job.type === "SUBSCRIPTION_EXPIRED"
    ) {
      if (typeof checkReminderEligibility !== "function") {
        throw new Error("REMINDER_ELIGIBILITY_CHECK_REQUIRED");
      }

      const eligible = await checkReminderEligibility({
        tenantId: job.tenantId,
        type: job.type,
        expiryDate: job.payload?.expiryDate,
        recipientEmail: job.recipientEmail,
        now,
      });

      if (eligible !== true) {
        const cancelled =
          await prisma.subscriptionEmailDelivery.updateMany({
            where: {
              id: job.id,
              status: "SENDING",
              attempts: job.attempts,
              leaseUntil: job.leaseUntil,
            },
            data: {
              status: "CANCELLED",
              leaseUntil: null,
              lastError: null,
            },
          });

        return {
          processed: true,
          sent: false,
          cancelled: cancelled.count === 1,
          eventKey: job.eventKey,
        };
      }
    }

    if (job.type === "PAYMENT_CONFIRMED") {
      if (typeof checkReceiptEligibility !== "function") {
        throw new Error("RECEIPT_ELIGIBILITY_CHECK_REQUIRED");
      }

      const eligible = await checkReceiptEligibility({
        tenantId: job.tenantId,
        recipientEmail: job.recipientEmail,
        paymentReference: job.payload?.paymentReference,
      });

      if (eligible !== true) {
        const cancelled =
          await prisma.subscriptionEmailDelivery.updateMany({
            where: {
              id: job.id,
              status: "SENDING",
              attempts: job.attempts,
              leaseUntil: job.leaseUntil,
            },
            data: {
              status: "CANCELLED",
              leaseUntil: null,
              lastError: null,
            },
          });

        return {
          processed: true,
          sent: false,
          cancelled: cancelled.count === 1,
          eventKey: job.eventKey,
        };
      }
    }

    const email = buildSubscriptionEmail({
      ...job.payload,
      type: job.type,
    });

    const result = await sendEmail({
      to: job.recipientEmail,
      ...email,
      eventKey: job.eventKey,
      idempotencyKey,
    });

    if (!result?.sent) {
      throw new Error(
        String(result?.reason || "EMAIL_SEND_UNCONFIRMED")
          .slice(0, 200)
      );
    }

    const updated =
      await prisma.subscriptionEmailDelivery.updateMany({
        where: {
          id: job.id,
          status: "SENDING",
          attempts: job.attempts,
          leaseUntil: job.leaseUntil,
        },
        data: {
          status: "SENT",
          providerMessageId:
            result.messageId || null,
          sentAt: new Date(),
          leaseUntil: null,
          lastError: null,
        },
      });

    return {
      processed: true,
      sent: updated.count === 1,
      eventKey: job.eventKey,
    };
  } catch (error) {
    const unknownOutcome =
      error?.code === "SUBSCRIPTION_EMAIL_OUTCOME_UNKNOWN";

    const finalAttempt = job.attempts >= MAX_ATTEMPTS;

    await prisma.subscriptionEmailDelivery.updateMany({
      where: {
        id: job.id,
        status: "SENDING",
        attempts: job.attempts,
        leaseUntil: job.leaseUntil,
      },
      data: {
        status: unknownOutcome
          ? "UNCERTAIN"
          : finalAttempt
            ? "FAILED"
            : "RETRY",
        leaseUntil: null,
        nextAttemptAt: new Date(
          now.getTime() + retryDelay(job.attempts)
        ),
        lastError:
          String(error?.message || "EMAIL_DELIVERY_FAILED")
            .slice(0, 500),
      },
    });

    return {
      processed: true,
      sent: false,
      retryable: !finalAttempt && !unknownOutcome,
      uncertain: unknownOutcome,
      eventKey: job.eventKey,
    };
  }
}

module.exports = {
  MAX_ATTEMPTS,
  LEASE_MS,
  retryDelay,
  scopedEventKey,
  enqueueSubscriptionEmail,
  claimOneEmail,
  recoverExpiredSendingEmails,
  processOneSubscriptionEmail,
};
