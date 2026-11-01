"use strict";

const {
  createMarketplaceCommissionProofAuthorityV2,
} = require("./marketplaceCommissionProofAuthorityV2");

const {
  createMarketplaceCommissionApprovalProvider,
} = require("./marketplaceCommissionApprovalProvider");

const {
  createMarketplaceCommissionProofApprovalHandlerV2,
} = require("./marketplaceCommissionProofApprovalHandlerV2");

const {
  executeMarketplaceCommissionProofApprovalV2,
} = require("./marketplaceCommissionApprovalProofExecutorV2");

/*
 * Marketplace commission approval composition.
 *
 * Deliberately not mounted in the application.
 * No environment reads, implicit credentials or network
 * connections during module import.
 *
 * A trusted, explicitly supplied configuration is required.
 * This factory does not enable approval routes, payment
 * posting, seller settlement or financial operations.
 */
function createMarketplaceCommissionApprovalRuntime({
  platformJwtSecret,
  proofSigningKey,
  reader,
  financialUrl,
  applicationUrl,
  PrismaClientClass,
} = {}) {
  const proofAuthority =
    createMarketplaceCommissionProofAuthorityV2({
      platformJwtSecret,
      proofSigningKey,
      reader,
    });

  const provider =
    createMarketplaceCommissionApprovalProvider({
      financialUrl,
      applicationUrl,
      PrismaClientClass,
    });

  const handler =
    createMarketplaceCommissionProofApprovalHandlerV2({
      proofAuthority,
      transactionProvider: provider.transactionProvider,
      execute: executeMarketplaceCommissionProofApprovalV2,
    });

  return Object.freeze({
    handler,
    disconnect: provider.disconnect,
    mounted: false,
    financialOperationsEnabled: false,
  });
}

module.exports = Object.freeze({
  createMarketplaceCommissionApprovalRuntime,
});
