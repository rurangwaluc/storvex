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

    async approveCommissionPolicy() {
      throw new Error("MARKETPLACE_FINANCIAL_EXECUTOR_DISABLED");
    },
  });
}

module.exports = Object.freeze({
  createCommissionFinancialExecutorRuntime,
});
