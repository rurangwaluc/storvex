"use strict";

const {
  ROLES,
  validateRuntimeCredentials,
} = require("./marketplaceRuntimeRoles");

const {
  executeMarketplaceCommissionProofApprovalV2,
} = require("../modules/marketplace/marketplaceCommissionApprovalProofExecutorV2");

function createCommissionFinancialExecutorRuntime({
  environment,
  transactionProvider,
  execute = executeMarketplaceCommissionProofApprovalV2,
} = {}) {
  validateRuntimeCredentials(
    ROLES.FINANCIAL_EXECUTOR,
    environment
  );

  if (
    typeof transactionProvider?.$transaction !== "function" ||
    typeof execute !== "function"
  ) {
    throw new Error("MARKETPLACE_FINANCIAL_EXECUTOR_NOT_CONFIGURED");
  }

  return Object.freeze({
    financialOperationsEnabled: false,

    // Existing public approval entrypoint remains disabled.
    async approveCommissionPolicy() {
      throw new Error("MARKETPLACE_FINANCIAL_EXECUTOR_DISABLED");
    },

    // Internal V2 integration only. No HTTP route is exposed.
    // All authorization is revalidated by the existing executor
    // and the protected PostgreSQL function.
    async executeProtectedApproval(input) {
      if (
        !input ||
        typeof input !== "object" ||
        Array.isArray(input) ||
        !input.actor ||
        !input.proof
      ) {
        throw new Error("MARKETPLACE_FINANCIAL_EXECUTOR_INPUT_DENIED");
      }

      return execute({
        transactionProvider,
        actor: input.actor,
        expectedTenantId: input.expectedTenantId,
        policyId: input.policyId,
        effectiveFrom: input.effectiveFrom,
        proof: input.proof,
      });
    },
  });
}

module.exports = Object.freeze({
  createCommissionFinancialExecutorRuntime,
});
