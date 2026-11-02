"use strict";

const { createCommissionPolicyDraft } = require("./marketplaceCommissionPolicyDraftExecutor");

const ID = /^[A-Za-z0-9_-]{1,128}$/;
function respond(res, status, code) { return res.status(status).json({ code }); }

/** Deliberately unmounted. Caller must apply platform authentication and owner middleware. */
function createMarketplaceCommissionPolicyDraftHttp({ transactionProvider, enabled = false } = {}) {
  return async function draftHttp(req, res) {
    res.set("Cache-Control", "no-store");
    if (!enabled || typeof transactionProvider?.$transaction !== "function") {
      return respond(res, 503, "MARKETPLACE_COMMISSION_POLICY_API_NOT_ENABLED");
    }
    const user = req?.platformUser;
    const actor = req?.marketplaceCommissionApprovalActor;
    if (!user || !actor || !ID.test(user.id || "") ||
        user.id !== actor.platformUserId || user.role !== "PLATFORM_OWNER" ||
        user.isActive !== true || actor.role !== "PLATFORM_OWNER" ||
        actor.transactionRevalidationRequired !== true ||
        actor.approvalAuthorized !== false) {
      return respond(res, 403, "MARKETPLACE_COMMISSION_PLATFORM_OWNER_REQUIRED");
    }
    const tenantId = req?.params?.tenantId;
    if (typeof tenantId !== "string" || !ID.test(tenantId) ||
        req?.body?.tenantId !== tenantId) {
      return respond(res, 400, "MARKETPLACE_COMMISSION_TENANT_INVALID");
    }
    try {
      const record = await createCommissionPolicyDraft({
        transactionProvider, actor: { ...actor, isActive: user.isActive }, input: req.body,
      });
      return res.status(201).json({policy: record});
    } catch (error) {
      if (error?.code === "MARKETPLACE_COMMISSION_POLICY_DRAFT_INVALID") {
        return respond(res, 400, error.code);
      }
      // Never disclose database/authorization internals to callers.
      return respond(res, 403, "MARKETPLACE_COMMISSION_POLICY_DRAFT_DENIED");
    }
  };
}
module.exports = Object.freeze({ createMarketplaceCommissionPolicyDraftHttp });
