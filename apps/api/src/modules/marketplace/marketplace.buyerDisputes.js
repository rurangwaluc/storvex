"use strict";
const { getWeb04RestrictedDb } = require("./marketplaceWeb04RestrictedDb");
const FLAG = "MARKETPLACE_BUYER_DISPUTE_CREATE_ENABLED";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REASONS = new Set(["DELIVERY_ISSUE","ITEM_ISSUE","PAYMENT_ISSUE","OTHER"]);

// No browser-provided customer/tenant ID accepted. Never change financial state.
async function createBuyerDispute({ db, customerId, orderId, reason, enabled = process.env[FLAG] === "true" }) {
  if (!enabled) return { code: "DISABLED", status: "UNAVAILABLE" };
  if (typeof customerId !== "string" || !customerId.trim()) return {code:"UNAUTHORIZED", status:"UNAVAILABLE"};
  if (typeof orderId !== "string" || !UUID.test(orderId) || !REASONS.has(reason))
    return {code:"INVALID", status:"UNAVAILABLE"};
  if (typeof db?.$queryRaw !== "function") return {code:"UNAVAILABLE", status:"UNAVAILABLE"};
  try {
    const rows = await db.$queryRaw`SELECT public."marketplaceBuyerOpenDispute"(${orderId},${customerId},${reason}) AS status`;
    if (!Array.isArray(rows) || rows.length !== 1) return {code:"UNAVAILABLE",status:"UNAVAILABLE"};
    const status=rows[0]?.status;
    if (!["OPEN","UNDER_REVIEW","WAITING_FOR_BUYER","RESOLVED","CLOSED"].includes(status))
      return {code:"NOT_FOUND",status:"UNAVAILABLE"};
    return {code:"RECORDED",status};
  } catch { return {code:"UNAVAILABLE",status:"UNAVAILABLE"}; }
}
async function postBuyerDispute(req,res) {
  res.set("Cache-Control", "private, no-store");
  const customerId = req.marketplaceCustomer?.id;
  if (!customerId) return res.status(401).json({message:"Sign in to continue."});
  const input=req.body;
  if (!input || typeof input!=="object" || Array.isArray(input) ||
      Object.keys(input).some(k=>k!=="reason"))
    return res.status(400).json({message:"Choose a dispute reason."});
  const result=await createBuyerDispute({db:getWeb04RestrictedDb(),customerId,orderId:req.params.orderId,reason:input.reason});
  if (result.code==="DISABLED") return res.status(503).json({message:"Dispute requests are not available yet. Contact the store using your order details."});
  if (result.code==="INVALID") return res.status(400).json({message:"Choose a valid dispute reason."});
  if (result.code==="NOT_FOUND") return res.status(404).json({message:"Order not found or dispute cannot be recorded."});
  if (result.code==="RECORDED") return res.status(200).json({status:result.status,message:"Your case status is recorded. No refund or payment outcome is implied."});
  return res.status(503).json({message:"Unable to record a dispute at this time. Please contact the store."});
}
module.exports=Object.freeze({createBuyerDispute,postBuyerDispute});
