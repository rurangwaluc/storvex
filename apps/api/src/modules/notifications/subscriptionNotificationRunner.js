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
    !prisma?.subscriptionEmailDelivery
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
    )
  ) {
    throw new Error("Notification runner operations required");
  }

  const reminders = await operations.queueReminders({
    prisma,
    now,
  });

  const receipts = await operations.queueReceipts({
    prisma,
    appliedSince,
  });

  const recovery = await operations.recover({
    prisma,
    now,
  });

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
