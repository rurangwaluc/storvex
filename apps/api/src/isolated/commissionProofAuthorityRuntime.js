"use strict";

const {
  ROLES,
  validateRuntimeCredentials,
} = require("./marketplaceRuntimeRoles");

const {
  createMarketplaceCommissionIsolatedAuthorityV2Draft,
} = require("../modules/marketplace/marketplaceCommissionIsolatedAuthorityV2Draft");

function createCommissionProofAuthorityRuntime({
  environment,
  reader,
  now,
} = {}) {
  validateRuntimeCredentials(
    ROLES.PROOF_AUTHORITY,
    environment
  );

  let publicKeys;

  try {
    publicKeys = JSON.parse(
      environment.PLATFORM_JWT_PUBLIC_KEYS
    );
  } catch {
    throw new Error("MARKETPLACE_PROOF_PUBLIC_KEYS_INVALID");
  }

  let proofKey;

  try {
    const encoded = environment.MARKETPLACE_APPROVAL_PROOF_KEY;

    if (
      typeof encoded !== "string" ||
      !/^[A-Za-z0-9+/]{43}=$/.test(encoded)
    ) {
      throw new Error("INVALID_PROOF_KEY");
    }

    proofKey = Buffer.from(encoded, "base64");

    if (
      proofKey.length !== 32 ||
      proofKey.toString("base64") !== encoded
    ) {
      throw new Error("INVALID_PROOF_KEY");
    }

    const authority =
      createMarketplaceCommissionIsolatedAuthorityV2Draft({
        publicKeys,
        issuer: "storvex-platform",
        audience: "storvex-platform-web",
        proofSigningKey: proofKey,
        reader,
        now,
      });

    return Object.freeze({
      issueApprovalProof: input =>
        authority.issueApprovalProof(input),

      async issueAuthenticatedApprovalProof({
        request,
        payload,
        authenticator,
      } = {}) {
        if (
          !authenticator ||
          typeof authenticator.verify !== "function" ||
          !request ||
          !payload ||
          typeof payload !== "object" ||
          Array.isArray(payload)
        ) {
          throw new Error("MARKETPLACE_PROOF_REQUEST_DENIED");
        }

        const {
          createHash,
        } = require("node:crypto");

        const digest = createHash("sha256")
          .update(JSON.stringify(payload))
          .digest("hex");

        if (
          request.payloadDigest !== digest ||
          request.operation !== "issue-approval-proof"
        ) {
          throw new Error("MARKETPLACE_PROOF_REQUEST_DENIED");
        }

        const verified = await authenticator.verify(request);

        if (
          verified.authenticated !== true ||
          verified.operation !== "issue-approval-proof" ||
          verified.payloadDigest !== digest
        ) {
          throw new Error("MARKETPLACE_PROOF_REQUEST_DENIED");
        }

        return authority.issueApprovalProof(payload);
      },

      financialOperationsEnabled: false,
    });
  } finally {
    if (proofKey) proofKey.fill(0);
  }
}

module.exports = Object.freeze({
  createCommissionProofAuthorityRuntime,
});
