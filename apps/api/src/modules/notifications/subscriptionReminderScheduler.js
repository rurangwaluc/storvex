"use strict";

const {
  subscriptionEmailDue,
} = require("./subscriptionEmailPolicy");

const {
  loadEligibleSubscriptionOwner,
  createSubscriptionReminderEligibility,
} = require("./subscriptionReminderEligibility");

const {
  enqueueSubscriptionEmail,
} = require("./subscriptionEmailOutbox");

async function queueDueSubscriptionReminders({
  prisma,
  now = new Date(),
  pageSize = 100,
  maxPages = 100,
  assertLeaseOwnership = async () => true,
} = {}) {
  if (
    !prisma?.tenant?.findMany ||
    !prisma?.subscriptionEmailDelivery ||
    typeof assertLeaseOwnership !== "function" ||
    !Number.isInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > 500 ||
    !Number.isInteger(maxPages) ||
    maxPages < 1 ||
    maxPages > 1000
  ) {
    throw new Error("Invalid reminder scheduler configuration");
  }

  const currentTime = new Date(now);
  if (!Number.isFinite(currentTime.getTime())) {
    throw new Error("Invalid reminder scheduler time");
  }

  const eligible = createSubscriptionReminderEligibility({
    prisma,
  });

  let cursorId = null;
  let scanned = 0;
  let queued = 0;
  let finished = false;

  for (let page = 0; page < maxPages; page++) {
    if ((await assertLeaseOwnership()) !== true) {
      throw new Error("SUBSCRIPTION_NOTIFICATION_LEASE_LOST");
    }

    const tenants = await prisma.tenant.findMany({
      where: {
        status: "ACTIVE",
        subscription: { isNot: null },
        ...(cursorId ? { id: { gt: cursorId } } : {}),
      },
      select: { id: true },
      orderBy: { id: "asc" },
      take: pageSize,
    });

    if (!tenants.length) {
      finished = true;
      break;
    }

    for (const tenant of tenants) {
      if ((await assertLeaseOwnership()) !== true) {
      throw new Error("SUBSCRIPTION_NOTIFICATION_LEASE_LOST");
    }
      scanned++;

      const details = await loadEligibleSubscriptionOwner({
        prisma,
        tenantId: tenant.id,
      });

      if (!details) continue;

      const { subscription, owner } = details;

      const due = subscriptionEmailDue({
        endDate: subscription.endDate,
        now: currentTime,
        timeZone: details.tenant.timezone || "Africa/Kigali",
        paid: true,
      });

      if (!due) continue;

      if (!(await eligible({
        tenantId: tenant.id,
        type: due.type,
        expiryDate: due.expiryDate,
        recipientEmail: owner.email,
        now: currentTime,
      }))) continue;

      if ((await assertLeaseOwnership()) !== true) {
      throw new Error("SUBSCRIPTION_NOTIFICATION_LEASE_LOST");
    }

      const event = await enqueueSubscriptionEmail({
        prisma,
        tenantId: tenant.id,
        eventKey: due.dedupeKey,
        type: due.type,
        recipientEmail: owner.email,
        payload: {
          businessName: details.tenant.name,
          planName: subscription.planKey || "STORVEX",
          expiryDate: due.expiryDate,
        },
      });

      if (event) queued++;
    }

    cursorId = tenants[tenants.length - 1].id;

    if (tenants.length < pageSize) {
      finished = true;
      break;
    }
  }

  if (!finished) {
    throw new Error(
      "Reminder scheduler page limit reached; scan incomplete"
    );
  }

  return { scanned, queued };
}

module.exports = {
  queueDueSubscriptionReminders,
};
