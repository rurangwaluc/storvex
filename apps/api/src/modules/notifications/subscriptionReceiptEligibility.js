"use strict";

const {
  validEmail,
} = require("./subscriptionReminderEligibility");

function createSubscriptionReceiptEligibility({ prisma } = {}) {
  if (
    typeof prisma?.tenant?.findUnique !== "function" ||
    typeof prisma?.user?.findMany !== "function"
  ) {
    throw new Error("Receipt eligibility dependencies required");
  }

  return async function checkReceiptEligibility({
    tenantId,
    recipientEmail,
  } = {}) {
    if (
      typeof tenantId !== "string" ||
      !tenantId.trim() ||
      !validEmail(recipientEmail)
    ) {
      return false;
    }

    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: {
        id: true,
        status: true,
      },
    });

    if (
      !tenant ||
      tenant.id !== tenantId ||
      tenant.status !== "ACTIVE"
    ) {
      return false;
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
    });

    // Match the queued recipient, not merely any current owner.
    return owners.some(owner =>
      validEmail(owner.email) &&
      owner.email.toLowerCase() === recipientEmail.toLowerCase()
    );
  };
}

module.exports = {
  createSubscriptionReceiptEligibility,
};
