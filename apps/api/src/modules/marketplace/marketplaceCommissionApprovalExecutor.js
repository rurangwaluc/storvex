"use strict";

/*
 * Internal Marketplace commission approval executor.
 *
 * No database client is created here.
 * No environment variables or connection strings are read.
 *
 * The caller must eventually supply a separately provisioned,
 * restricted transaction provider.
 *
 * IMPORTANT:
 * - Never accept actor identity from an HTTP body.
 * - Never expose the transaction provider to clients.
 * - No approval route is connected to this module.
 * - This is not a database-level impersonation defense:
 *   EXECUTE privileges must remain restricted.
 */

const ID = /^[A-Za-z0-9_-]{1,128}$/;

function deny(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function validId(value) {
  return typeof value === "string" && ID.test(value);
}

function validateActor(actor) {
  return (
    actor &&
    typeof actor === "object" &&
    validId(actor.platformUserId) &&
    actor.role === "PLATFORM_OWNER" &&
    actor.transactionRevalidationRequired === true &&
    actor.approvalAuthorized === false
  );
}

function validateEffectiveDate(value) {
  return (
    value instanceof Date &&
    Number.isFinite(value.getTime())
  );
}

async function executeMarketplaceCommissionApproval({
  transactionProvider,
  actor,
  policyId,
  effectiveFrom,
  clientProvidedApprover,
} = {}) {
  if (
    !validateActor(actor) ||
    !validId(policyId) ||
    !validateEffectiveDate(effectiveFrom) ||
    clientProvidedApprover !== undefined
  ) {
    deny("MARKETPLACE_COMMISSION_APPROVAL_INPUT_DENIED");
  }

  if (
    !transactionProvider ||
    typeof transactionProvider.$transaction !== "function"
  ) {
    deny("MARKETPLACE_COMMISSION_APPROVAL_CONNECTION_REQUIRED");
  }

  try {
    return await transactionProvider.$transaction(
      async tx => {
        if (typeof tx?.$queryRaw !== "function") {
          deny("MARKETPLACE_COMMISSION_APPROVAL_TRANSACTION_INVALID");
        }

        /*
         * The SQL function independently locks and checks
         * the current platform staff row and policy draft.
         *
         * PostgreSQL binds parameters separately, avoiding
         * user-controlled SQL interpolation.
         */
        const rows = await tx.$queryRaw`
          SELECT public."marketplaceApproveCommissionPolicy"(
            ${policyId}::text,
            ${actor.platformUserId}::text,
            ${effectiveFrom}::timestamp(3)
          ) AS "policyId"
        `;

        if (
          !Array.isArray(rows) ||
          rows.length !== 1 ||
          rows[0]?.policyId !== policyId
        ) {
          deny("MARKETPLACE_COMMISSION_APPROVAL_RESULT_INVALID");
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
      error?.code ===
      "MARKETPLACE_COMMISSION_APPROVAL_TRANSACTION_INVALID" ||
      error?.code ===
      "MARKETPLACE_COMMISSION_APPROVAL_RESULT_INVALID"
    ) {
      throw error;
    }

    deny("MARKETPLACE_COMMISSION_APPROVAL_EXECUTION_FAILED");
  }
}

module.exports = Object.freeze({
  executeMarketplaceCommissionApproval,
});
