"use strict";
const { buyerPaymentStatus } = require("./marketplaceBuyerPaymentStatus");
const FLAG = "MARKETPLACE_VERIFIED_PAYMENT_STATUS_READ_ENABLED";
const TOKEN = /^[A-Za-z0-9_-]{20,240}$/;
const fallback = () => buyerPaymentStatus(null);

// Backend-only bearer token obtained from the validated public tracking route.
// No app-role SELECT on any financial table is required or permitted.
// SQL authorization derives tenant and request from the token, never the browser.
async function readBuyerAuthorizedPaymentStatus(token, {
  db, enabled = process.env[FLAG] === "true",
} = {}) {
  if (!enabled || typeof token !== "string" || !TOKEN.test(token) ||
      typeof db?.$queryRaw !== "function") return fallback();
  try {
    const rows = await db.$queryRaw`
      SELECT public."marketplaceBuyerPaymentStatusByTrackingToken"(${token}) AS status
    `;
    if (!Array.isArray(rows) || rows.length !== 1) return fallback();
    const status = rows[0]?.status;
    if (!["PENDING", "SUCCESS", "FAILED", "CANCELLED"].includes(status)) {
      return fallback();
    }
    return buyerPaymentStatus({
      source: "INDEPENDENTLY_VERIFIED_BACKEND",
      tenantAuthorized: true,
      requestAuthorized: true,
      verifiedTransaction: status === "SUCCESS",
      status,
    });
  } catch {
    return fallback();
  }
}
module.exports = Object.freeze({ readBuyerAuthorizedPaymentStatus });
