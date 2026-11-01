"use strict";

const {
  VERSION,
  canonicalPayload,
} = require("./marketplaceCommissionApprovalProofV2");

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const HEX = /^[0-9a-f]{64}$/;

function deny(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

/*
 * Protected V2 executor, deliberately unmounted.
 *
 * Never signs proofs and never loads signing keys.
 * Only the protected PostgreSQL function can authorize
 * approval after independently verifying the signed
 * tenant, proof, replay nonce and current owner status.
 */
async function executeMarketplaceCommissionProofApprovalV2({
  transactionProvider,
  actor,
  expectedTenantId,
  policyId,
  effectiveFrom,
  proof,
} = {}) {
  if (
    !actor ||
    typeof actor.platformUserId !== "string" ||
    !ID.test(actor.platformUserId) ||
    actor.role !== "PLATFORM_OWNER" ||
    actor.transactionRevalidationRequired !== true ||
    actor.approvalAuthorized !== false ||
    typeof expectedTenantId !== "string" ||
    !ID.test(expectedTenantId) ||
    typeof policyId !== "string" ||
    !ID.test(policyId) ||
    !(effectiveFrom instanceof Date) ||
    !Number.isFinite(effectiveFrom.getTime()) ||
    !proof ||
    typeof proof !== "object" ||
    Array.isArray(proof)
  ) {
    deny("MARKETPLACE_APPROVAL_V2_INPUT_DENIED");
  }

  const effectiveIso = effectiveFrom.toISOString();

  if (
    proof.version !== VERSION ||
    proof.actorId !== actor.platformUserId ||
    proof.tenantId !== expectedTenantId ||
    proof.policyId !== policyId ||
    proof.effectiveFrom !== effectiveIso ||
    typeof proof.signature !== "string" ||
    !HEX.test(proof.signature)
  ) {
    deny("MARKETPLACE_APPROVAL_V2_PROOF_MISMATCH");
  }

  try {
    canonicalPayload(proof);
  } catch {
    deny("MARKETPLACE_APPROVAL_V2_PROOF_INVALID");
  }

  const now = Date.now();
  const nowSeconds = Math.floor(now / 1000);

  if (
    proof.expiresAt <= nowSeconds ||
    proof.expiresAt > nowSeconds + 120 ||
    effectiveFrom.getTime() <= now
  ) {
    deny("MARKETPLACE_APPROVAL_V2_PROOF_EXPIRED");
  }

  if (
    typeof transactionProvider?.$transaction !== "function"
  ) {
    deny("MARKETPLACE_APPROVAL_V2_PROVIDER_REQUIRED");
  }

  try {
    return await transactionProvider.$transaction(
      async tx => {
        if (typeof tx?.$queryRaw !== "function") {
          deny("MARKETPLACE_APPROVAL_V2_TRANSACTION_INVALID");
        }

        const rows = await tx.$queryRaw`
          SELECT
            public."marketplaceApproveCommissionPolicyWithProofV2"(
              ${policyId}::text,
              ${expectedTenantId}::text,
              ${actor.platformUserId}::text,
              ${effectiveIso}::timestamp(3),
              ${proof.nonce}::text,
              ${BigInt(proof.expiresAt)}::bigint,
              ${proof.signature}::text
            ) AS "policyId"
        `;

        if (
          !Array.isArray(rows) ||
          rows.length !== 1 ||
          rows[0]?.policyId !== policyId
        ) {
          deny("MARKETPLACE_APPROVAL_V2_RESULT_INVALID");
        }

        return Object.freeze({
          tenantId: expectedTenantId,
          policyId,
          approvalRecorded: true,
          ledgerPostingAuthorized: false,
          financialOperationsEnabled: false,
        });
      },
      {
        maxWait: 3000,
        timeout: 10000,
      }
    );
  } catch (error) {
    if (
      typeof error?.code === "string" &&
      error.code.startsWith("MARKETPLACE_APPROVAL_V2_")
    ) {
      throw error;
    }

    deny("MARKETPLACE_APPROVAL_V2_EXECUTION_FAILED");
  }
}

module.exports = Object.freeze({
  executeMarketplaceCommissionProofApprovalV2,
});
