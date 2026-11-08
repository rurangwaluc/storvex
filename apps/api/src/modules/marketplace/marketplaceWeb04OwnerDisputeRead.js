"use strict";
// Read only and feature-flagged. The trusted DB function independently locks
// account/session/membership/tenant and verifies order ownership in that tenant.
const { readAccountSessionCookie } = require("../auth/businessAccess.guard");
const FLAG = "MARKETPLACE_DISPUTE_OPERATOR_READ_ENABLED";
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const STATES = new Set(["OPEN", "UNDER_REVIEW", "WAITING_FOR_BUYER", "RESOLVED", "CLOSED"]);
const VALID_ACTORS = new Set(["BUYER", "AUTHORIZED_OPERATOR"]);
function unavailable() { return { code: "UNAVAILABLE" }; }
async function readOwnerDispute({ db, owner, sessionToken, orderId, enabled = process.env[FLAG] === "true" } = {}) {
  if (!enabled) return { code: "DISABLED" };
  if (!owner || ![owner.tenantId, owner.accountId, owner.membershipId].every(v => typeof v === "string" && ID.test(v)) ||
      typeof sessionToken !== "string" || !/^[a-f0-9]{64}$/.test(sessionToken)) return { code: "UNAUTHORIZED" };
  if (typeof orderId !== "string" || !UUID.test(orderId) || typeof db?.$queryRaw !== "function") return unavailable();
  try {
    const rows = await db.$queryRaw`SELECT public."marketplaceOwnerDisputeByOrder"(${owner.tenantId},${orderId},${owner.accountId},${owner.membershipId},${sessionToken}) AS record`;
    if (!Array.isArray(rows) || rows.length !== 1) return unavailable();
    const record = rows[0]?.record;
    if (!record || typeof record !== "object") return unavailable();
    if (record.status === "NONE_RECORDED" && record.caseId === null) return { code: "NONE_RECORDED" };
    if (!UUID.test(record.caseId || "") || !STATES.has(record.status) || !Array.isArray(record.history) || record.history.length > 50) return unavailable();
    const history = record.history.map(entry => ({
      status: entry?.status, actor: entry?.actor, at: entry?.at,
    }));
    if (history.some(entry => !STATES.has(entry.status) || !VALID_ACTORS.has(entry.actor) || typeof entry.at !== "string" || Number.isNaN(Date.parse(entry.at)))) return unavailable();
    return { code: "RECORDED", caseId: record.caseId, status: record.status, history };
  } catch { return unavailable(); }
}
function createGetOwnerDispute({ db } = {}) {
  return async function getOwnerDispute(req, res) {
    res.set("Cache-Control", "no-store");
    const result = await readOwnerDispute({ db, owner: req.marketplaceFinancialOwner,
      sessionToken: readAccountSessionCookie(req), orderId: req.params?.orderId });
    if (result.code === "UNAUTHORIZED") return res.status(403).json({ code: "DISPUTE_OWNER_REQUIRED" });
    if (result.code === "DISABLED") return res.status(503).json({ code: "DISPUTE_REVIEW_NOT_ENABLED" });
    if (result.code === "NONE_RECORDED") return res.status(200).json({ status: "NONE_RECORDED", history: [] });
    if (result.code !== "RECORDED") return res.status(503).json({ code: "DISPUTE_REVIEW_UNAVAILABLE" });
    return res.status(200).json({ caseId: result.caseId, status: result.status, history: result.history });
  };
}
module.exports = Object.freeze({ readOwnerDispute, createGetOwnerDispute });
