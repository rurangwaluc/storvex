"use strict";

const {
  queueDueSubscriptionReminders,
} = require("./subscriptionReminderScheduler");

const {
  queueVerifiedPaymentReceipts,
} = require("./subscriptionPaymentReceipts");

const {
  recoverExpiredSendingEmails,
  processOneSubscriptionEmail,
} = require("./subscriptionEmailOutbox");

const {
  createSubscriptionReminderEligibility,
} = require("./subscriptionReminderEligibility");

const {
  createSubscriptionResendSender,
} = require("./subscriptionResendAdapter");

const {
  createSubscriptionReceiptEligibility,
} = require("./subscriptionReceiptEligibility");

const {
  acquireSubscriptionNotificationLease,
  renewSubscriptionNotificationLease,
  releaseSubscriptionNotificationLease,
} = require("./subscriptionNotificationLease");

const defaultLeaseOperations = Object.freeze({
  acquire: acquireSubscriptionNotificationLease,
  renew: renewSubscriptionNotificationLease,
  release: releaseSubscriptionNotificationLease,
});

const defaultOperations = Object.freeze({
  queueReminders: queueDueSubscriptionReminders,
  queueReceipts: queueVerifiedPaymentReceipts,
  recover: recoverExpiredSendingEmails,
  processOne: processOneSubscriptionEmail,
  eligibilityFactory: createSubscriptionReminderEligibility,
  receiptEligibilityFactory: createSubscriptionReceiptEligibility,
  senderFactory: createSubscriptionResendSender,
});

async function runSubscriptionNotifications({
  prisma,
  env = process.env,
  now = new Date(),
  operations = defaultOperations,
  leaseOperations = defaultLeaseOperations,
  maxDeliveries = 20,
} = {}) {
  if (
    !Number.isInteger(maxDeliveries) ||
    maxDeliveries < 1 ||
    maxDeliveries > 100 ||
    !(now instanceof Date) ||
    !Number.isFinite(now.getTime())
  ) {
    throw new Error("Invalid notification runner configuration");
  }

  // Both gates must be enabled explicitly.
  // Importing or calling this function never starts a worker.
  const preparationEnabled =
    env?.STORVEX_SUBSCRIPTION_EMAIL_PREPARATION_ENABLED === "true";

  const deliveryEnabled =
    preparationEnabled &&
    env?.STORVEX_SUBSCRIPTION_EMAIL_DELIVERY_ENABLED === "true";

  if (!preparationEnabled) {
    return {
      enabled: false,
      deliveryEnabled: false,
      scannedReminders: 0,
      scannedPayments: 0,
      recovered: 0,
      processed: 0,
      sent: 0,
      uncertain: 0,
    };
  }

  // An explicit start date prevents sending receipts for
  // payments completed before notifications were introduced.
  const cutoffText =
    env?.STORVEX_SUBSCRIPTION_EMAIL_RECEIPTS_SINCE;

  if (
    typeof cutoffText !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(cutoffText)
  ) {
    throw new Error("Receipt start date required");
  }

  const appliedSince = new Date(cutoffText);

  if (
    !Number.isFinite(appliedSince.getTime()) ||
    appliedSince.toISOString() !== cutoffText ||
    appliedSince > now
  ) {
    throw new Error("Invalid receipt start date");
  }

  if (
    !prisma?.tenant ||
    !prisma?.payment ||
    !prisma?.paymentAttempt ||
    !prisma?.user ||
    !prisma?.subscriptionEmailDelivery ||
    !prisma?.subscriptionNotificationLease
  ) {
    throw new Error("Notification runner database required");
  }

  const required = [
    "queueReminders",
    "queueReceipts",
    "recover",
    "processOne",
    "eligibilityFactory",
    "receiptEligibilityFactory",
    "senderFactory",
  ];

  if (
    !operations ||
    required.some(name =>
      typeof operations[name] !== "function"
    ) ||
    !leaseOperations ||
    ["acquire", "renew", "release"].some(name =>
      typeof leaseOperations[name] !== "function"
    )
  ) {
    throw new Error("Notification runner operations required");
  }

  // Preparation is globally coordinated. Delivery continues
  // to use independent, atomic database outbox claims.
  const lease = await leaseOperations.acquire({
    prisma,
    now: new Date(),
  });

  if (!lease || typeof lease.acquired !== "boolean") {
    throw new Error("Invalid notification lease result");
  }

  if (!lease.acquired) {
    return {
      enabled: true,
      deliveryEnabled,
      skipped: true,
      reason: "LEASE_BUSY",
      scannedReminders: 0,
      scannedPayments: 0,
      recovered: 0,
      processed: 0,
      sent: 0,
      uncertain: 0,
    };
  }

  if (typeof lease.token !== "string" || !lease.token) {
    throw new Error("Acquired notification lease lacks token");
  }

  const assertLeaseOwnership = async () => {
    const owned = await leaseOperations.renew({
      prisma,
      token: lease.token,
      now: new Date(),
    });

    if (owned !== true) {
      throw new Error("SUBSCRIPTION_NOTIFICATION_LEASE_LOST");
    }

    return true;
  };

  let reminders;
  let receipts;
  let recovery;

  try {
    await assertLeaseOwnership();

    reminders = await operations.queueReminders({
      prisma,
      now,
      assertLeaseOwnership,
    });

    await assertLeaseOwnership();

    receipts = await operations.queueReceipts({
      prisma,
      appliedSince,
      assertLeaseOwnership,
    });

    await assertLeaseOwnership();

    recovery = await operations.recover({
      prisma,
      now,
    });

    await assertLeaseOwnership();
  } finally {
    // The owner token prevents a former worker from
    // releasing another worker's lease.
    const released = await leaseOperations.release({
      prisma,
      token: lease.token,
      now: new Date(),
    });

    if (released !== true) {
      throw new Error("SUBSCRIPTION_NOTIFICATION_LEASE_LOST");
    }
  }

  const result = {
    enabled: true,
    deliveryEnabled,
    scannedReminders: reminders.scanned,
    scannedPayments: receipts.scanned,
    recovered: recovery.recovered,
    processed: 0,
    sent: 0,
    uncertain: 0,
  };

  if (!deliveryEnabled) {
    return result;
  }

  const sender = operations.senderFactory({ env });
  const eligibility = operations.eligibilityFactory({ prisma });
  const receiptEligibility =
    operations.receiptEligibilityFactory({ prisma });

  for (let i = 0; i < maxDeliveries; i++) {
    const delivery = await operations.processOne({
      prisma,
      now: new Date(),
      sendEmail: sender,
      checkReminderEligibility: eligibility,
      checkReceiptEligibility: receiptEligibility,
    });

    if (delivery?.processed !== true) break;

    result.processed++;

    if (delivery.sent === true) result.sent++;
    if (delivery.uncertain === true) result.uncertain++;
  }

  return result;
}

module.exports = {
  runSubscriptionNotifications,
};
