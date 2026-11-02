"use strict";

const { VERSION } =
  require("./marketplaceCommissionApprovalProofV2");

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const BEARER =
  /^Bearer ([A-Za-z0-9_-]+[.][A-Za-z0-9_-]+[.][A-Za-z0-9_-]+)$/i;
const ISO =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function validId(value) {
  return typeof value === "string" && ID.test(value);
}

function validDate(value) {
  if (typeof value !== "string" || !ISO.test(value)) {
    return null;
  }

  const date = new Date(value);

  return Number.isFinite(date.getTime()) &&
    date.toISOString() === value
    ? date
    : null;
}

function respond(res, status, code) {
  return res.status(status).json({ code });
}

/*
 * V2 approval handler, deliberately unmounted.
 *
 * The expected tenant comes from the route identity.
 * The independent authority must verify policy ownership.
 *
 * A future protected V2 executor must independently
 * enforce the same tenant identity in PostgreSQL.
 *
 * This handler cannot issue proofs or approve policies.
 */
function createMarketplaceCommissionProofApprovalHandlerV2({
  proofAuthority,
  transactionProvider,
  execute,
} = {}) {
  return async function approvalHandlerV2(req, res) {
    res.set("Cache-Control", "no-store");

    if (
      typeof proofAuthority?.issueApprovalProof !== "function" ||
      typeof transactionProvider?.$transaction !== "function" ||
      typeof execute !== "function"
    ) {
      return respond(
        res, 503,
        "MARKETPLACE_APPROVAL_V2_NOT_ENABLED"
      );
    }

    const actor = req?.marketplaceCommissionApprovalActor;
    const platformUser = req?.platformUser;

    if (
      !actor ||
      !validId(actor.platformUserId) ||
      actor.role !== "PLATFORM_OWNER" ||
      actor.transactionRevalidationRequired !== true ||
      actor.approvalAuthorized !== false ||
      actor.platformUserId !== platformUser?.id ||
      platformUser?.role !== "PLATFORM_OWNER" ||
      platformUser?.isActive !== true
    ) {
      return respond(
        res, 403,
        "MARKETPLACE_APPROVAL_V2_OWNER_DENIED"
      );
    }

    const authorization = req?.headers?.authorization;
    const token = typeof authorization === "string"
      ? BEARER.exec(authorization)
      : null;

    if (!token) {
      return respond(
        res, 401,
        "MARKETPLACE_APPROVAL_V2_TOKEN_REQUIRED"
      );
    }

    const expectedTenantId = req?.params?.tenantId;
    const policyId = req?.params?.policyId;

    if (!validId(expectedTenantId) || !validId(policyId)) {
      return respond(
        res, 400,
        "MARKETPLACE_APPROVAL_V2_TARGET_INVALID"
      );
    }

    const body = req?.body;

    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      Object.keys(body).length !== 1 ||
      !Object.hasOwn(body, "effectiveFrom")
    ) {
      return respond(
        res, 400,
        "MARKETPLACE_APPROVAL_V2_BODY_INVALID"
      );
    }

    const effectiveFrom = validDate(body.effectiveFrom);

    if (!effectiveFrom || effectiveFrom.getTime() <= Date.now()) {
      return respond(
        res, 400,
        "MARKETPLACE_APPROVAL_V2_DATE_INVALID"
      );
    }

    try {
      const proof = await proofAuthority.issueApprovalProof({
        platformAccessToken: token[1],
        expectedTenantId,
        policyId,
        effectiveFrom: effectiveFrom.toISOString(),
      });

      if (
        !proof ||
        proof.version !== VERSION ||
        proof.actorId !== actor.platformUserId ||
        proof.tenantId !== expectedTenantId ||
        proof.policyId !== policyId ||
        proof.effectiveFrom !== effectiveFrom.toISOString()
      ) {
        throw new Error("V2_PROOF_MISMATCH");
      }

      const result = await execute({
        transactionProvider,
        actor,
        expectedTenantId,
        policyId,
        effectiveFrom,
        proof,
      });

      if (
        result?.policyId !== policyId ||
        result?.tenantId !== expectedTenantId ||
        result?.approvalRecorded !== true ||
        result?.ledgerPostingAuthorized !== false ||
        result?.financialOperationsEnabled !== false
      ) {
        throw new Error("V2_APPROVAL_RESULT_INVALID");
      }

      return res.status(200).json({
        tenantId: expectedTenantId,
        policyId,
        status: "APPROVED",
      });
    } catch {
      return respond(
        res, 503,
        "MARKETPLACE_APPROVAL_V2_FAILED"
      );
    }
  };
}

module.exports = Object.freeze({
  createMarketplaceCommissionProofApprovalHandlerV2,
});
