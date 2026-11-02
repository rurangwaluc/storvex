"use strict";

const {
  createApprovalProofV2,
} = require("./marketplaceCommissionApprovalProofV2");

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const ISO =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function deny() {
  const error = new Error(
    "MARKETPLACE_PUBLIC_KEY_AUTHORITY_V2_DENIED"
  );
  error.code =
    "MARKETPLACE_PUBLIC_KEY_AUTHORITY_V2_DENIED";
  throw error;
}

function validId(value) {
  return typeof value === "string" && ID.test(value);
}

function validDate(value) {
  return (
    typeof value === "string" &&
    ISO.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value
  );
}

/*
 * Local draft only, deliberately unmounted.
 *
 * This authority receives only a public-token verifier
 * and a separate approval-proof signing key.
 * It never accepts a Platform JWT shared signing secret.
 *
 * A separate runtime trust boundary is still required
 * before production approval activation.
 */
function createMarketplaceCommissionPublicKeyProofAuthorityV2Draft({
  tokenVerifier,
  proofSigningKey,
  reader,
  now = () => Date.now(),
} = {}) {
  if (
    typeof tokenVerifier?.verify !== "function" ||
    !Buffer.isBuffer(proofSigningKey) ||
    proofSigningKey.length < 32 ||
    typeof reader?.platformUser?.findUnique !== "function" ||
    typeof reader?.marketplaceCommissionPolicy?.findUnique !==
      "function" ||
    typeof now !== "function"
  ) {
    deny();
  }

  const key = Buffer.from(proofSigningKey);

  return Object.freeze({
    async issueApprovalProof({
      platformAccessToken,
      expectedTenantId,
      policyId,
      effectiveFrom,
    } = {}) {
      if (
        typeof platformAccessToken !== "string" ||
        !platformAccessToken ||
        !validId(expectedTenantId) ||
        !validId(policyId) ||
        !validDate(effectiveFrom)
      ) {
        deny();
      }

      const issuedAt = now();

      if (
        !Number.isSafeInteger(issuedAt) ||
        issuedAt < 0 ||
        Date.parse(effectiveFrom) <= issuedAt
      ) {
        deny();
      }

      let verified;
      let user;
      let policy;

      try {
        verified = tokenVerifier.verify(platformAccessToken);

        if (!validId(verified?.platformUserId)) {
          deny();
        }

        user = await reader.platformUser.findUnique({
          where: { id: verified.platformUserId },
          select: {
            id: true,
            role: true,
            isActive: true,
          },
        });

        policy =
          await reader.marketplaceCommissionPolicy.findUnique({
            where: { id: policyId },
            select: {
              id: true,
              tenantId: true,
              status: true,
            },
          });
      } catch {
        deny();
      }

      if (
        user?.id !== verified.platformUserId ||
        user.role !== "PLATFORM_OWNER" ||
        user.isActive !== true ||
        policy?.id !== policyId ||
        policy.tenantId !== expectedTenantId ||
        policy.status !== "DRAFT"
      ) {
        deny();
      }

      return createApprovalProofV2({
        actorId: user.id,
        tenantId: policy.tenantId,
        policyId: policy.id,
        effectiveFrom,
        signingKey: key,
        ttlSeconds: 90,
        now: issuedAt,
      });
    },
  });
}

module.exports = Object.freeze({
  createMarketplaceCommissionPublicKeyProofAuthorityV2Draft,
});
