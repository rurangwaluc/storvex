"use strict";

const {
  createMarketplacePlatformPublicJwtVerifierDraft,
} = require("./marketplacePlatformPublicJwtVerifierDraft");
const {
  createMarketplaceCommissionPublicKeyProofAuthorityV2Draft,
} = require("./marketplaceCommissionPublicKeyProofAuthorityV2Draft");
const {
  createMarketplaceCommissionApprovalProvider,
} = require("./marketplaceCommissionApprovalProvider");
const {
  createMarketplaceCommissionProofApprovalHandlerV2,
} = require("./marketplaceCommissionProofApprovalHandlerV2");
const {
  executeMarketplaceCommissionProofApprovalV2,
} = require("./marketplaceCommissionApprovalProofExecutorV2");

/** Explicit, unmounted RS256 composition; never enables marketplace finances. */
function createMarketplaceCommissionApprovalRs256Runtime({
  platformPublicKey,
  proofSigningKey,
  reader,
  financialUrl,
  applicationUrl,
  PrismaClientClass,
} = {}) {
  const tokenVerifier = createMarketplacePlatformPublicJwtVerifierDraft({
    publicKey: platformPublicKey,
  });
  const proofAuthority = createMarketplaceCommissionPublicKeyProofAuthorityV2Draft({
    tokenVerifier,
    proofSigningKey,
    reader,
  });
  const provider = createMarketplaceCommissionApprovalProvider({
    financialUrl,
    applicationUrl,
    PrismaClientClass,
  });
  const handler = createMarketplaceCommissionProofApprovalHandlerV2({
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

module.exports = Object.freeze({ createMarketplaceCommissionApprovalRs256Runtime });
