"use strict";

const {
  subscriptionEmailDue,
} = require("./subscriptionEmailPolicy");

const REMINDER_TYPES = new Set([
  "EXPIRY_REMINDER_5_DAYS",
  "EXPIRY_REMINDER_1_DAY",
  "SUBSCRIPTION_EXPIRED",
]);

function validEmail(value) {
  return (
    typeof value === "string" &&
    value.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
  );
}

async function loadEligibleSubscriptionOwner({
  prisma,
  tenantId,
}) {
  if (
    !prisma?.tenant?.findUnique ||
    !prisma?.user?.findMany ||
    typeof tenantId !== "string" ||
    !tenantId.trim()
  ) {
    throw new Error("Eligibility dependencies required");
  }

  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: {
      id: true,
      name: true,
      status: true,
      timezone: true,
      subscription: {
        select: {
          status: true,
          accessMode: true,
          startDate: true,
          endDate: true,
          trialEndDate: true,
          lastPaymentAt: true,
          planKey: true,
        },
      },
    },
  });

  if (!tenant || tenant.status !== "ACTIVE") {
    return null;
  }

  const subscription = tenant.subscription;

  if (
    !subscription ||
    subscription.status === "SUSPENDED" ||
    subscription.accessMode === "SUSPENDED" ||
    subscription.accessMode === "TRIAL" ||
    !subscription.lastPaymentAt
  ) {
    return null;
  }

  const owners = await prisma.user.findMany({
    where: {
      tenantId,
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

  if (!owner) return null;

  return { tenant, subscription, owner };
}

function createSubscriptionReminderEligibility({ prisma }) {
  return async function checkReminderEligibility({
    tenantId,
    type,
    expiryDate,
    recipientEmail,
    now = new Date(),
  }) {
    if (
      !REMINDER_TYPES.has(type) ||
      !validEmail(recipientEmail)
    ) return false;

    const result = await loadEligibleSubscriptionOwner({
      prisma,
      tenantId,
    });

    if (!result) return false;

    const { tenant, subscription, owner } = result;

    if (
      owner.email.toLowerCase() !==
      recipientEmail.toLowerCase()
    ) return false;

    const currentTime = new Date(now);
    const endDate = new Date(subscription.endDate);
    const trialEnd = subscription.trialEndDate
      ? new Date(subscription.trialEndDate)
      : null;

    if (
      !Number.isFinite(currentTime.getTime()) ||
      !Number.isFinite(endDate.getTime())
    ) return false;

    // Suppress paid reminders while an active trial remains.
    if (
      trialEnd &&
      Number.isFinite(trialEnd.getTime()) &&
      trialEnd > currentTime
    ) return false;

    if (
      type === "SUBSCRIPTION_EXPIRED"
        ? currentTime < endDate
        : currentTime >= endDate
    ) return false;

    const due = subscriptionEmailDue({
      endDate,
      now: currentTime,
      timeZone: tenant.timezone || "Africa/Kigali",
      paid: true,
    });

    return (
      due?.type === type &&
      due.expiryDate === expiryDate
    );
  };
}

module.exports = {
  validEmail,
  loadEligibleSubscriptionOwner,
  createSubscriptionReminderEligibility,
};
