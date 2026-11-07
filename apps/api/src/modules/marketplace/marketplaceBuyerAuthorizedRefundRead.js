"use strict";

// Off by default. Only an approved protected function may access refund records.
const FLAG = "MARKETPLACE_BUYER_REFUND_READ_ENABLED";
const TOKEN = /^[A-Za-z0-9_-]{20,240}$/;
const LABELS = Object.freeze({
  REQUESTED: ["Refund requested", "A refund request has been recorded. This does not mean it has been approved."],
  PROCESSING: ["Refund being processed", "A refund is being processed. Funds are not yet confirmed as returned."],
  SUCCEEDED: ["Refund recorded as completed", "The refund record is marked completed. Confirm the returned funds with your payment provider or store; processing times can vary."],
  FAILED: ["Refund not completed", "The recorded refund attempt failed. Contact the store for assistance."],
  CANCELLED: ["Refund cancelled", "The recorded refund request was cancelled. Contact the store for assistance."],
  NONE_RECORDED: ["No recorded refund", "No refund is recorded for the verified payment in this system. This does not rule out other store arrangements."],
});
const unavailable = () => Object.freeze({
  status:"UNAVAILABLE", label:"Refund progress unavailable",
  message:"An authorized refund update is not available. Contact the store with your order number; do not assume a refund has been approved or completed.",
});
async function readBuyerAuthorizedRefundProgress(token,{db,enabled=process.env[FLAG]==="true"}={}) {
  if (!enabled || typeof token!=="string" || !TOKEN.test(token) ||
      typeof db?.$queryRaw!=="function") return unavailable();
  try {
    const rows=await db.$queryRaw`SELECT public."marketplaceBuyerRefundProgressByTrackingToken"(${token}) AS status`;
    if (!Array.isArray(rows) || rows.length!==1) return unavailable();
    const status=rows[0]?.status;
    if (!Object.prototype.hasOwnProperty.call(LABELS,status)) return unavailable();
    const [label,message]=LABELS[status];
    return Object.freeze({status,label,message});
  } catch { return unavailable(); }
}
module.exports=Object.freeze({readBuyerAuthorizedRefundProgress});
