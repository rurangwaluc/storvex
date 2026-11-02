"use strict";

const {
  VERSION,
  canonicalPayload,
} = require("./marketplaceCommissionApprovalProof");

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const SIGNATURE = /^[a-f0-9]{64}$/;

function deny(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

/*
 * This executor does not sign approvals.
 *
 * A separately authenticated issuing authority must
 * provide the proof. The database independently verifies
 * the HMAC, expiration, replay nonce and staff authority.
 *
 * This module is not mounted in the application.
 */

async function executeMarketplaceCommissionProofApproval({
  transactionProvider,
  actor,
  policyId,
  effectiveFrom,
  proof,
} = {}) {
  if (
    !actor ||
    typeof actor !== "object" ||
    typeof actor.platformUserId !== "string" ||
    !ID.test(actor.platformUserId) ||
    actor.role !== "PLATFORM_OWNER" ||
    actor.transactionRevalidationRequired !== true ||
    actor.approvalAuthorized !== false ||
    typeof policyId !== "string" ||
    !ID.test(policyId) ||
    !(effectiveFrom instanceof Date) ||
    !Number.isFinite(effectiveFrom.getTime()) ||
    !proof ||
    typeof proof !== "object" ||
    Array.isArray(proof)
  ) {
    deny("MARKETPLACE_APPROVAL_PROOF_INPUT_DENIED");
  }

  const effectiveIso = effectiveFrom.toISOString();

  if (
    proof.version !== VERSION ||
    proof.actorId !== actor.platformUserId ||
    proof.policyId !== policyId ||
    proof.effectiveFrom !== effectiveIso ||
    typeof proof.signature !== "string" ||
    !SIGNATURE.test(proof.signature)
  ) {
    deny("MARKETPLACE_APPROVAL_PROOF_MISMATCH");
  }

  try {
    canonicalPayload(proof);
  } catch {
    deny("MARKETPLACE_APPROVAL_PROOF_INVALID");
  }

  const nowSeconds = Math.floor(Date.now() / 1000);

  if (
    proof.expiresAt <= nowSeconds ||
    proof.expiresAt > nowSeconds + 120 ||
    effectiveFrom.getTime() <= Date.now()
  ) {
    deny("MARKETPLACE_APPROVAL_PROOF_EXPIRED");
  }

  if (
    !transactionProvider ||
    typeof transactionProvider.$transaction !== "function"
  ) {
    deny("MARKETPLACE_APPROVAL_PROOF_PROVIDER_REQUIRED");
  }

  try {
    return await transactionProvider.$transaction(
      async tx => {
        if (typeof tx?.$queryRaw !== "function") {
          deny("MARKETPLACE_APPROVAL_PROOF_TRANSACTION_INVALID");
        }

        // Exactly one protected, proof-verifying operation.
        // The SQL function itself locks/rechecks the actor,
        // approves the draft and records audit + nonce.
        const rows = await tx.$queryRaw`
          SELECT
            public."marketplaceApproveCommissionPolicyWithProof"(
              ${policyId}::text,
              ${actor.platformUserId}::text,
              ${effectiveFrom}::timestamp(3),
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
          deny("MARKETPLACE_APPROVAL_PROOF_RESULT_INVALID");
        }

        return Object.freeze({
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
      error.code.startsWith(
        "MARKETPLACE_APPROVAL_PROOF_"
      )
    ) {
      throw error;
    }

    deny("MARKETPLACE_APPROVAL_PROOF_EXECUTION_FAILED");
  }
}

module.exports = Object.freeze({
  executeMarketplaceCommissionProofApproval,
});
