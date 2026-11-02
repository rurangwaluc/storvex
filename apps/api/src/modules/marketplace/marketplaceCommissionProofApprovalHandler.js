"use strict";

const {
  executeMarketplaceCommissionProofApproval,
} = require("./marketplaceCommissionApprovalProofExecutor");

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const DATE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function respond(res, status, code) {
  res.set("Cache-Control", "no-store");
  return res.status(status).json({ code });
}

function validDate(value) {
  if (typeof value !== "string" || !DATE.test(value)) {
    return null;
  }

  const parsed = new Date(value);

  return Number.isFinite(parsed.getTime()) &&
    parsed.toISOString() === value &&
    parsed.getTime() > Date.now()
      ? parsed
      : null;
}

/*
 * INTERNAL HANDLER, NOT MOUNTED.
 *
 * proofAuthority must be independently authenticated and
 * independently authorized to issue approval proofs.
 *
 * This module does NOT establish that trust boundary.
 * No production proof authority is configured here.
 *
 * Never pass a client-supplied proof or signing key.
 */
function createMarketplaceCommissionProofApprovalHandler({
  transactionProvider,
  proofAuthority,
  execute = executeMarketplaceCommissionProofApproval,
} = {}) {
  if (typeof execute !== "function") {
    throw new TypeError("Invalid approval executor");
  }

  return async function approvalHandler(req, res) {
    res.set("Cache-Control", "no-store");

    // Missing dependencies leave the feature unavailable.
    if (
      typeof transactionProvider?.$transaction !== "function" ||
      typeof proofAuthority?.issueApprovalProof !== "function"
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
      actor.approvalAuthorized !== false ||
      actor.platformUserId !== req.platformUser?.id ||
      req.platformUser?.role !== "PLATFORM_OWNER" ||
      req.platformUser?.isActive !== true
    ) {
      return respond(
        res, 403,
        "MARKETPLACE_COMMISSION_APPROVAL_DENIED"
      );
    }

    // Forward the original bearer credential only
    // to the independently verifying proof authority.
    const authorization = req.headers?.authorization;

    const tokenMatch =
      typeof authorization === "string"
        ? /^Bearer ([A-Za-z0-9_-]+[.][A-Za-z0-9_-]+[.][A-Za-z0-9_-]+)$/i.exec(
            authorization
          )
        : null;

    if (!tokenMatch) {
      return respond(
        res, 401,
        "MARKETPLACE_COMMISSION_PLATFORM_TOKEN_REQUIRED"
      );
    }

    const platformAccessToken = tokenMatch[1];

    const policyId = req.params?.policyId;

    if (typeof policyId !== "string" || !ID.test(policyId)) {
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

    const effectiveFrom = validDate(body.effectiveFrom);

    if (!effectiveFrom) {
      return respond(
        res, 400,
        "MARKETPLACE_COMMISSION_EFFECTIVE_DATE_INVALID"
      );
    }

    try {
      // The authority must independently validate the actor
      // and request. This handler cannot create a signature.
      const proof = await proofAuthority.issueApprovalProof({
        platformAccessToken,
        policyId,
        effectiveFrom: effectiveFrom.toISOString(),
      });

      if (!proof) {
        throw new Error("APPROVAL_PROOF_NOT_ISSUED");
      }

      const result = await execute({
        transactionProvider,
        actor,
        policyId,
        effectiveFrom,
        proof,
      });

      if (
        result?.policyId !== policyId ||
        result?.approvalRecorded !== true ||
        result?.ledgerPostingAuthorized !== false ||
        result?.financialOperationsEnabled !== false
      ) {
        throw new Error("APPROVAL_RESULT_INVALID");
      }

      return res.status(200).json({
        policyId,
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
  createMarketplaceCommissionProofApprovalHandler,
});
