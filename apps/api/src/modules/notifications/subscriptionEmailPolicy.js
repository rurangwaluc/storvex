"use strict";

const DAY_MS = 86400000;

function calendarDate(value, timeZone = "Africa/Kigali") {
  const date = value instanceof Date ? value : new Date(value);

  if (!Number.isFinite(date.getTime())) {
    throw new Error("Invalid subscription date");
  }

  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  const get = type =>
    parts.find(part => part.type === type)?.value;

  const year = Number(get("year"));
  const month = Number(get("month"));
  const day = Number(get("day"));

  return {
    year,
    month,
    day,
    key: [
      String(year).padStart(4, "0"),
      String(month).padStart(2, "0"),
      String(day).padStart(2, "0"),
    ].join("-"),
    ordinal: Date.UTC(year, month - 1, day) / DAY_MS,
  };
}

function subscriptionEmailDue({
  endDate,
  now = new Date(),
  timeZone = "Africa/Kigali",
  paid = false,
}) {
  if (!paid) return null;

  const expiry = calendarDate(endDate, timeZone);
  const today = calendarDate(now, timeZone);
  const remainingDays = expiry.ordinal - today.ordinal;

  const type = {
    5: "EXPIRY_REMINDER_5_DAYS",
    1: "EXPIRY_REMINDER_1_DAY",
    0: "SUBSCRIPTION_EXPIRED",
  }[remainingDays];

  if (!type) return null;

  return {
    type,
    expiryDate: expiry.key,
    remainingDays,
    // A new expiry date defines a new reminder cycle.
    dedupeKey: `${type}:${expiry.key}`,
  };
}

function paymentConfirmationDue({
  paymentReference,
  paymentStatus,
  attemptStatus,
}) {
  if (
    paymentStatus !== "SUCCESS" ||
    attemptStatus !== "APPLIED" ||
    typeof paymentReference !== "string" ||
    !/^RENEW_[A-Za-z0-9_-]{2,94}$/.test(paymentReference)
  ) {
    return null;
  }

  return {
    type: "PAYMENT_CONFIRMED",
    dedupeKey: `PAYMENT_CONFIRMED:${paymentReference}`,
  };
}

module.exports = {
  calendarDate,
  subscriptionEmailDue,
  paymentConfirmationDue,
};
