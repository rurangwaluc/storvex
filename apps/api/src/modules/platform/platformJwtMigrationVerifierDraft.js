"use strict";

const jwt = require("jsonwebtoken");

const {
  createMarketplacePlatformJwtKeyringDraft,
} = require(
  "../marketplace/marketplacePlatformJwtKeyringDraft"
);

function deny() {
  const error = new Error(
    "PLATFORM_JWT_MIGRATION_DENIED"
  );
  error.code = "PLATFORM_JWT_MIGRATION_DENIED";
  throw error;
}

/*
 * Migration draft, NOT wired into live middleware.
 *
 * Legacy HS256 acceptance is explicit and optional.
 * No environment reads or secret fallbacks.
 *
 * RS256 uses a separate public-key keyring.
 * This module must NOT be used for commission approval:
 * that authority must always enforce RS256 only.
 */
function createPlatformJwtMigrationVerifierDraft({
  publicKeys,
  issuer,
  audience,
  allowLegacyHs256 = false,
  legacySecret,
  now = () => Date.now(),
} = {}) {
  if (
    typeof allowLegacyHs256 !== "boolean" ||
    typeof now !== "function"
  ) {
    deny();
  }

  if (
    allowLegacyHs256 &&
    (
      typeof legacySecret !== "string" ||
      Buffer.byteLength(legacySecret) < 32
    )
  ) {
    deny();
  }

  // Reject unnecessary legacy secret exposure when
  // legacy acceptance has been disabled.
  if (!allowLegacyHs256 && legacySecret !== undefined) {
    deny();
  }

  const publicVerifier =
    createMarketplacePlatformJwtKeyringDraft({
      publicKeys,
      issuer,
      audience,
      now,
    });

  return Object.freeze({
    verify(token) {
      if (
        typeof token !== "string" ||
        !token ||
        token.length > 8192
      ) {
        deny();
      }

      let decoded;

      try {
        decoded = jwt.decode(token, {
          complete: true,
        });
      } catch {
        deny();
      }

      const algorithm = decoded?.header?.alg;

      if (algorithm === "RS256") {
        try {
          return Object.freeze({
            ...publicVerifier.verify(token),
            credentialVersion: "RS256",
          });
        } catch {
          deny();
        }
      }

      if (
        algorithm !== "HS256" ||
        !allowLegacyHs256
      ) {
        deny();
      }

      const time = now();

      if (
        !Number.isSafeInteger(time) ||
        time < 0
      ) {
        deny();
      }

      let claims;

      try {
        claims = jwt.verify(token, legacySecret, {
          algorithms: ["HS256"],
          clockTimestamp: Math.floor(time / 1000),
          maxAge: "12h",
        });
      } catch {
        deny();
      }

      // Legacy Platform tokens had no required
      // issuer/audience/kid. Never reinterpret them as
      // new RS256 migration credentials.
      if (
        !claims ||
        typeof claims !== "object" ||
        Array.isArray(claims) ||
        claims.scope !== "PLATFORM" ||
        claims.tokenType !== "PLATFORM_ACCESS" ||
        typeof claims.sub !== "string" ||
        !/^[A-Za-z0-9_-]{1,64}$/.test(claims.sub) ||
        claims.userId !== claims.sub ||
        !Number.isInteger(claims.iat) ||
        !Number.isInteger(claims.exp) ||
        claims.exp <= claims.iat ||
        claims.iss !== undefined ||
        claims.aud !== undefined ||
        decoded.header.kid !== undefined
      ) {
        deny();
      }

      return Object.freeze({
        platformUserId: claims.sub,
        credentialVersion: "LEGACY_HS256",
      });
    },
  });
}

module.exports = Object.freeze({
  createPlatformJwtMigrationVerifierDraft,
});
