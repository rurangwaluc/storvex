"use strict";
// The function operates on tenant-bound, server-owned case records only.
// Never infer a dispute from a refund, payment redirect, browser input or store contact.
const FLAG = "MARKETPLACE_BUYER_DISPUTE_READ_ENABLED";
const TOKEN = /^[A-Za-z0-9_-]{20,240}$/;
const STATES = Object.freeze({
  OPEN: ["Case recorded", "A dispute case has been recorded. This does not mean a refund is approved."],
  UNDER_REVIEW: ["Under review", "The recorded dispute is under review. No outcome is confirmed."],
  WAITING_FOR_BUYER: ["Information requested", "The case requires additional information. Contact the store or support through your existing order channels."],
  RESOLVED: ["Case resolved", "The dispute is recorded as resolved. This status alone does not prove payment or a refund."],
  CLOSED: ["Case closed", "The case is recorded as closed. This status alone does not prove a refund."],
  NONE_RECORDED: ["No case recorded", "No dispute case is recorded for this order in STORVEX. Contact the store if you need help."],
});
const unavailable = () => Object.freeze({
  status: "UNAVAILABLE", label: "Dispute progress unavailable",
  message: "No authorized dispute update is available. Contact the store with your order number; do not assume a case has been opened or resolved.",
});
async function readBuyerAuthorizedDisputeProgress(token, {db, enabled=process.env[FLAG]==="true"}={}) {
  if (!enabled || typeof token!=="string" || !TOKEN.test(token) ||
      typeof db?.$queryRaw!=="function") return unavailable();
  try {
    const rows=await db.$queryRaw`SELECT public."marketplaceBuyerDisputeProgressByTrackingToken"(${token}) AS status`;
    if (!Array.isArray(rows) || rows.length!==1) return unavailable();
    const status=rows[0]?.status;
    if (!Object.prototype.hasOwnProperty.call(STATES,status)) return unavailable();
    const [label,message]=STATES[status];
    return Object.freeze({status,label,message});
  } catch { return unavailable(); }
}
module.exports=Object.freeze({ readBuyerAuthorizedDisputeProgress });
