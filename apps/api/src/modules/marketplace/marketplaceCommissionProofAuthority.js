"use strict";

const jwt = require("jsonwebtoken");
const {
  createApprovalProof,
} = require("./marketplaceCommissionApprovalProof");

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const ISO =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function denied() {
  const error = new Error(
    "MARKETPLACE_APPROVAL_AUTHORITY_DENIED"
  );
  error.code = "MARKETPLACE_APPROVAL_AUTHORITY_DENIED";
  throw error;
}

function validDate(value) {
  if (typeof value !== "string" || !ISO.test(value)) {
    return false;
  }

  const parsed = new Date(value);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString() === value
  );
}

/*
 * Local implementation of an independent proof authority.
 *
 * This module:
 * - independently verifies the original Platform JWT
 * - independently reads current Platform Owner status
 * - independently checks the tenant-owned draft policy
 * - creates short-lived, single-use signed proofs
 *
 * It does not load the application's database connection.
 * It does not load credentials from environment variables.
 * It does not expose HTTP routes.
 *
 * IMPORTANT:
 * Its security independence depends on a future isolated
 * runtime and dedicated read-only database credentials.
 */
function createMarketplaceCommissionProofAuthority({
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
    denied();
  }

  const jwtSecret = platformJwtSecret;
  const signingKey = Buffer.from(proofSigningKey);

  return Object.freeze({
    async issueApprovalProof({
      platformAccessToken,
      policyId,
      effectiveFrom,
    } = {}) {
      if (
        typeof platformAccessToken !== "string" ||
        !platformAccessToken ||
        typeof policyId !== "string" ||
        !ID.test(policyId) ||
        !validDate(effectiveFrom)
      ) {
        denied();
      }

      let claims;

      try {
        claims = jwt.verify(
          platformAccessToken,
          jwtSecret,
          {
            algorithms: ["HS256"],
            clockTimestamp: Math.floor(now() / 1000),
            maxAge: "12h",
          }
        );
      } catch {
        denied();
      }

      if (
        !claims ||
        claims.scope !== "PLATFORM" ||
        claims.tokenType !== "PLATFORM_ACCESS" ||
        typeof claims.sub !== "string" ||
        !ID.test(claims.sub) ||
        claims.userId !== claims.sub ||
        !Number.isInteger(claims.iat) ||
        !Number.isInteger(claims.exp)
      ) {
        denied();
      }

      let user;
      let policy;

      try {
        // No reliance on a caller-provided actor object.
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
        denied();
      }

      if (
        !user ||
        user.id !== claims.sub ||
        user.role !== "PLATFORM_OWNER" ||
        user.isActive !== true ||
        !policy ||
        policy.id !== policyId ||
        typeof policy.tenantId !== "string" ||
        !ID.test(policy.tenantId) ||
        policy.status !== "DRAFT"
      ) {
        denied();
      }

      const issuedAt = now();

      if (
        !Number.isFinite(issuedAt) ||
        issuedAt < 0 ||
        Date.parse(effectiveFrom) <= issuedAt
      ) {
        denied();
      }

      // Database approval function independently repeats
      // owner and draft checks while holding row locks.
      return createApprovalProof({
        actorId: user.id,
        policyId: policy.id,
        effectiveFrom,
        signingKey,
        ttlSeconds: 90,
        now: issuedAt,
      });
    },
  });
}

module.exports = Object.freeze({
  createMarketplaceCommissionProofAuthority,
});
