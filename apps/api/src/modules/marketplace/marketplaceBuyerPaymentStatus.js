"use strict";

// Read-only buyer presentation contract. Finance is not enabled and no provider
// status, seller sale, or browser redirect is evidence of received funds.
const STATES = Object.freeze({
  PENDING: "Payment is being checked. Do not pay again until it is resolved.",
  SUCCESS: "Payment confirmed by the payment provider.",
  FAILED: "Payment was not confirmed. Contact the store before trying again.",
  CANCELLED: "This payment was cancelled. No successful payment is confirmed.",
  UNAVAILABLE: "Online payment confirmation is not available for this order. Follow the agreed payment arrangements with the store.",
});

function buyerPaymentStatus(record) {
  // A deliberate, fail-closed default until an independently verified,
  // tenant-restricted read service is implemented and separately enabled.
  if (record == null) return Object.freeze({
    status: "UNAVAILABLE", verified: false, label: "Payment confirmation unavailable",
    message: STATES.UNAVAILABLE,
  });

  // Never infer payment from intent/attempt status, order completion, a
  // callback, client data, or an unverified provider event.
  if (typeof record !== "object" || Array.isArray(record) ||
      record.source !== "INDEPENDENTLY_VERIFIED_BACKEND" ||
      record.tenantAuthorized !== true ||
      record.requestAuthorized !== true ||
      !Object.prototype.hasOwnProperty.call(STATES, record.status) ||
      record.status === "UNAVAILABLE" ||
      (record.status === "SUCCESS" && record.verifiedTransaction !== true)) {
    return buyerPaymentStatus(null);
  }

  // The verified read source must be implemented and reviewed before any
  // non-UNAVAILABLE record is ever passed by a route handler.
  return Object.freeze({
    status: record.status,
    verified: record.status === "SUCCESS" && record.verifiedTransaction === true,
    label: ({PENDING:"Payment being checked", SUCCESS:"Payment confirmed",FAILED:"Payment not confirmed",CANCELLED:"Payment cancelled"})[record.status],
    message: STATES[record.status],
  });
}
module.exports = Object.freeze({ buyerPaymentStatus });
