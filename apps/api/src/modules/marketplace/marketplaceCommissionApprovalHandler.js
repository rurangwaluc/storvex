"use strict";

const {
  executeMarketplaceCommissionApproval,
} = require("./marketplaceCommissionApprovalExecutor");

const ID = /^[A-Za-z0-9_-]{1,128}$/;

function respond(res, status, code) {
  res.set("Cache-Control", "no-store");
  return res.status(status).json({ code });
}

function parseEffectiveFrom(value) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
  ) {
    return null;
  }

  const date = new Date(value);

  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString() !== value
  ) {
    return null;
  }

  return date;
}

/*
 * Internal, dependency-injected HTTP handler.
 *
 * It MUST be mounted only after:
 * 1. requirePlatformAuth
 * 2. requirePlatformRole("PLATFORM_OWNER")
 * 3. requireMarketplaceCommissionApprovalOwner
 *
 * The authenticated identity comes from server middleware,
 * never from the request body.
 *
 * Creating this handler does not mount or activate a route.
 */
function createMarketplaceCommissionApprovalHandler({
  transactionProvider,
  execute = executeMarketplaceCommissionApproval,
} = {}) {
  if (
    typeof execute !== "function"
  ) {
    throw new TypeError("Invalid approval executor");
  }

  return async function commissionApprovalHandler(req, res) {
    res.set("Cache-Control", "no-store");

    if (
      !transactionProvider ||
      typeof transactionProvider.$transaction !== "function"
    ) {
      return respond(
        res, 503,
        "MARKETPLACE_COMMISSION_APPROVAL_NOT_ENABLED"
      );
    }

    const actor = req.marketplaceCommissionApprovalActor;

    if (
      !actor ||
      typeof actor.platformUserId !== "string" ||
      !ID.test(actor.platformUserId) ||
      actor.role !== "PLATFORM_OWNER" ||
      actor.transactionRevalidationRequired !== true ||
      actor.approvalAuthorized !== false
    ) {
      return respond(
        res, 403,
        "MARKETPLACE_COMMISSION_APPROVAL_DENIED"
      );
    }

    const policyId = req.params?.policyId;

    if (
      typeof policyId !== "string" ||
      !ID.test(policyId)
    ) {
      return respond(
        res, 400,
        "MARKETPLACE_COMMISSION_POLICY_ID_INVALID"
      );
    }

    const body = req.body;

    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      Object.keys(body).length !== 1 ||
      !Object.hasOwn(body, "effectiveFrom")
    ) {
      return respond(
        res, 400,
        "MARKETPLACE_COMMISSION_APPROVAL_BODY_INVALID"
      );
    }

    const effectiveFrom =
      parseEffectiveFrom(body.effectiveFrom);

    if (!effectiveFrom || effectiveFrom <= new Date()) {
      return respond(
        res, 400,
        "MARKETPLACE_COMMISSION_EFFECTIVE_DATE_INVALID"
      );
    }

    try {
      const result = await execute({
        transactionProvider,
        actor,
        policyId,
        effectiveFrom,
      });

      if (
        result?.approvalRecorded !== true ||
        result?.policyId !== policyId ||
        result?.ledgerPostingAuthorized !== false ||
        result?.financialOperationsEnabled !== false
      ) {
        return respond(
          res, 503,
          "MARKETPLACE_COMMISSION_APPROVAL_RESULT_INVALID"
        );
      }

      return res.status(200).json({
        policyId: result.policyId,
        status: "APPROVED",
      });
    } catch {
      return respond(
        res, 503,
        "MARKETPLACE_COMMISSION_APPROVAL_FAILED"
      );
    }
  };
}

module.exports = Object.freeze({
  createMarketplaceCommissionApprovalHandler,
});
