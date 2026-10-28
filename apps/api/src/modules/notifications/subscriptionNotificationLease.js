"use strict";

const { randomUUID } = require("node:crypto");

const LEASE_KEY = "SUBSCRIPTION_NOTIFICATION_PREPARATION";
const LEASE_DURATION_MS = 300000;

function validate(prisma, now) {
  if (
    !prisma?.subscriptionNotificationLease?.create ||
    !prisma?.subscriptionNotificationLease?.updateMany ||
    !(now instanceof Date) ||
    !Number.isFinite(now.getTime())
  ) {
    throw new Error("Invalid notification lease dependencies");
  }
}

function validToken(token) {
  return (
    typeof token === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(token)
  );
}

async function acquireSubscriptionNotificationLease({
  prisma,
  now = new Date(),
  token = randomUUID(),
} = {}) {
  validate(prisma, now);

  if (!validToken(token)) {
    throw new Error("Invalid notification lease token");
  }

  const leaseUntil = new Date(
    now.getTime() + LEASE_DURATION_MS
  );

  try {
    await prisma.subscriptionNotificationLease.create({
      data: {
        key: LEASE_KEY,
        ownerToken: token,
        leaseUntil,
      },
    });

    return { acquired: true, token, leaseUntil };
  } catch (error) {
    if (error?.code !== "P2002") throw error;
  }

  const updated =
    await prisma.subscriptionNotificationLease.updateMany({
      where: {
        key: LEASE_KEY,
        OR: [
          { leaseUntil: null },
          { leaseUntil: { lt: now } },
        ],
      },
      data: {
        ownerToken: token,
        leaseUntil,
      },
    });

  return {
    acquired: updated.count === 1,
    token: updated.count === 1 ? token : null,
    leaseUntil: updated.count === 1 ? leaseUntil : null,
  };
}

async function renewSubscriptionNotificationLease({
  prisma,
  token,
  now = new Date(),
} = {}) {
  validate(prisma, now);

  if (!validToken(token)) {
    throw new Error("Invalid notification lease token");
  }

  const updated =
    await prisma.subscriptionNotificationLease.updateMany({
      where: {
        key: LEASE_KEY,
        ownerToken: token,
        leaseUntil: { gt: now },
      },
      data: {
        leaseUntil: new Date(
          now.getTime() + LEASE_DURATION_MS
        ),
      },
    });

  return updated.count === 1;
}

async function releaseSubscriptionNotificationLease({
  prisma,
  token,
  now = new Date(),
} = {}) {
  validate(prisma, now);

  if (!validToken(token)) {
    throw new Error("Invalid notification lease token");
  }

  const updated =
    await prisma.subscriptionNotificationLease.updateMany({
      where: {
        key: LEASE_KEY,
        ownerToken: token,
      },
      data: {
        ownerToken: null,
        leaseUntil: null,
      },
    });

  return updated.count === 1;
}

module.exports = {
  LEASE_KEY,
  LEASE_DURATION_MS,
  acquireSubscriptionNotificationLease,
  renewSubscriptionNotificationLease,
  releaseSubscriptionNotificationLease,
};
