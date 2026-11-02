"use strict";

const jwt = require("jsonwebtoken");
const {
  createApprovalProofV2,
} = require("./marketplaceCommissionApprovalProofV2");

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const ISO =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function deny() {
  const error = new Error(
    "MARKETPLACE_APPROVAL_V2_AUTHORITY_DENIED"
  );
  error.code =
    "MARKETPLACE_APPROVAL_V2_AUTHORITY_DENIED";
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
 * Local V2 proof authority logic.
 *
 * Independently verifies:
 * - signed Platform access token
 * - current active Platform Owner
 * - exact draft policy identity
 * - expected tenant against database tenant
 *
 * It never trusts a caller-supplied actor object.
 *
 * No environment access, HTTP route, database connection
 * creation, deployment configuration or financial action.
 *
 * Runtime and credential isolation remain prerequisites
 * before real commission approval can be enabled.
 */
function createMarketplaceCommissionProofAuthorityV2({
  platformJwtSecret,
  proofSigningKey,
  reader,
  now = () => Date.now(),
} = {}) {
  if (
    typeof platformJwtSecret !== "string" ||
    Buffer.byteLength(platformJwtSecret) < 32 ||
    !Buffer.isBuffer(proofSigningKey) ||
    proofSigningKey.length < 32 ||
    typeof reader?.platformUser?.findUnique !== "function" ||
    typeof reader?.marketplaceCommissionPolicy?.findUnique !==
      "function" ||
    typeof now !== "function"
  ) {
    deny();
  }

  const jwtSecret = platformJwtSecret;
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

      let claims;

      try {
        claims = jwt.verify(
          platformAccessToken,
          jwtSecret,
          {
            algorithms: ["HS256"],
            clockTimestamp: Math.floor(issuedAt / 1000),
            maxAge: "12h",
          }
        );
      } catch {
        deny();
      }

      if (
        !claims ||
        claims.scope !== "PLATFORM" ||
        claims.tokenType !== "PLATFORM_ACCESS" ||
        !validId(claims.sub) ||
        claims.userId !== claims.sub ||
        !Number.isInteger(claims.iat) ||
        !Number.isInteger(claims.exp)
      ) {
        deny();
      }

      let user;
      let policy;

      try {
        user = await reader.platformUser.findUnique({
          where: { id: claims.sub },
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
        !user ||
        user.id !== claims.sub ||
        user.role !== "PLATFORM_OWNER" ||
        user.isActive !== true ||
        !policy ||
        policy.id !== policyId ||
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
  createMarketplaceCommissionProofAuthorityV2,
});
