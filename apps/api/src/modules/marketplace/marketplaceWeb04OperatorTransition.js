"use strict";

const { inspectMarketplaceFinancialTransaction } = require("./marketplaceFinancialTransactionAuthorization");
const { readAccountSessionCookie } = require("../auth/businessAccess.guard");

const FEATURE = "MARKETPLACE_DISPUTE_OPERATOR_TRANSITIONS_ENABLED";
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const CASE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATES = new Set(["UNDER_REVIEW", "WAITING_FOR_BUYER", "RESOLVED", "CLOSED"]);

/**
 * An operator update is NON-FINANCIAL case progress only. No refund approval,
 * ledger movement, payout, transaction modification or payment confirmation.
 * The active session, account, tenant and membership are locked and checked
 * in the SAME transaction as the proposed database function call.
 */
async function advanceDispute({ db, owner, sessionToken, caseId, status,
  enabled = process.env[FEATURE] === "true",
  inspector = inspectMarketplaceFinancialTransaction } = {}) {
  if (!enabled) return Object.freeze({ code: "DISABLED" });
  if (!owner || typeof owner !== "object" ||
      ![owner.accountId, owner.membershipId, owner.tenantId].every(v => typeof v === "string" && ID.test(v)) ||
      typeof sessionToken !== "string" || !/^[a-f0-9]{64}$/.test(sessionToken))
    return Object.freeze({ code: "UNAUTHORIZED" });
  if (typeof caseId !== "string" || !CASE_ID.test(caseId) || !STATES.has(status))
    return Object.freeze({ code: "INVALID" });
  if (typeof db?.$transaction !== "function" || typeof inspector !== "function")
    return Object.freeze({ code: "UNAVAILABLE" });

  try {
    const result = await db.$transaction(async tx => {
      const proof = await inspector({ tx, owner, sessionToken });
      if (proof?.transactionInspectionPassed !== true ||
          proof.accountId !== owner.accountId ||
          proof.membershipId !== owner.membershipId ||
          proof.tenantId !== owner.tenantId) throw new Error("OPERATOR_AUTHORIZATION_DENIED");
      const rows = await tx.$queryRaw`
        SELECT public."marketplaceOperatorAdvanceDispute"(
          ${owner.tenantId}, ${caseId}, ${status},
          ${owner.accountId}, ${owner.membershipId},
          ${sessionToken}
        ) AS status
      `;
      if (!Array.isArray(rows) || rows.length !== 1 ||
          !["UNDER_REVIEW", "WAITING_FOR_BUYER", "RESOLVED", "CLOSED"].includes(rows[0]?.status))
        throw new Error("DISPUTE_UPDATE_NOT_VERIFIED");
      return rows[0].status;
    }, { timeout: 10000 });
    return Object.freeze({ code: "RECORDED", status: result });
  } catch {
    return Object.freeze({ code: "UNAVAILABLE" });
  }
}

function createPostDisputeTransition({ db, inspector } = {}) {
  return async function postDisputeTransition(req, res) {
    res.set("Cache-Control", "no-store");
    const owner = req.marketplaceFinancialOwner;
    if (!owner) return res.status(403).json({ code: "DISPUTE_OWNER_REQUIRED" });
    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).length !== 1 || !Object.hasOwn(body, "status"))
      return res.status(400).json({ code: "DISPUTE_UPDATE_INVALID" });
    const result = await advanceDispute({
      db, inspector, owner, sessionToken: readAccountSessionCookie(req),
      caseId: req.params?.caseId, status: body.status,
    });
    if (result.code === "DISABLED") return res.status(503).json({ code: "DISPUTE_UPDATES_NOT_ENABLED" });
    if (result.code === "INVALID") return res.status(400).json({ code: "DISPUTE_UPDATE_INVALID" });
    if (result.code === "UNAUTHORIZED") return res.status(403).json({ code: "DISPUTE_OWNER_REQUIRED" });
    if (result.code !== "RECORDED") return res.status(503).json({ code: "DISPUTE_UPDATE_UNAVAILABLE" });
    return res.status(200).json({ status: result.status,
      message: "Case progress updated. This does not authorize any refund or payment action." });
  };
}
module.exports = Object.freeze({ advanceDispute, createPostDisputeTransition });
