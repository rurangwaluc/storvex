"use strict";

const jwt = require("jsonwebtoken");
const { createPublicKey } = require("node:crypto");

const ID = /^[A-Za-z0-9_-]{1,128}$/;

function deny() {
  const error = new Error(
    "MARKETPLACE_PLATFORM_PUBLIC_JWT_DENIED"
  );
  error.code =
    "MARKETPLACE_PLATFORM_PUBLIC_JWT_DENIED";
  throw error;
}

/*
 * Draft public-key verifier.
 *
 * Accepts RSA public keys and RS256 Platform access
 * tokens only. Never signs tokens.
 *
 * Does not grant commission approval authorization.
 * Current Platform login is unchanged.
 */
function createMarketplacePlatformPublicJwtVerifierDraft({
  publicKey,
  now = () => Date.now(),
} = {}) {
  let key;

  try {
    if (
      typeof publicKey !== "string" ||
      !publicKey.includes("BEGIN PUBLIC KEY") ||
      typeof now !== "function"
    ) {
      deny();
    }

    key = createPublicKey(publicKey);

    if (key.asymmetricKeyType !== "rsa") {
      deny();
    }

    if (
      key.asymmetricKeyDetails?.modulusLength < 2048
    ) {
      deny();
    }
  } catch {
    deny();
  }

  return Object.freeze({
    verify(token) {
      const timestamp = now();

      if (
        typeof token !== "string" ||
        !token ||
        !Number.isSafeInteger(timestamp) ||
        timestamp < 0
      ) {
        deny();
      }

      let claims;

      try {
        claims = jwt.verify(token, key, {
          algorithms: ["RS256"],
          clockTimestamp: Math.floor(timestamp / 1000),
          maxAge: "12h",
        });
      } catch {
        deny();
      }

      if (
        !claims ||
        typeof claims !== "object" ||
        Array.isArray(claims) ||
        claims.scope !== "PLATFORM" ||
        claims.tokenType !== "PLATFORM_ACCESS" ||
        typeof claims.sub !== "string" ||
        !ID.test(claims.sub) ||
        claims.userId !== claims.sub ||
        !Number.isInteger(claims.iat) ||
        !Number.isInteger(claims.exp) ||
        claims.exp <= claims.iat
      ) {
        deny();
      }

      // The database must separately revalidate the
      // user's current role, active status and tenant.
      return Object.freeze({
        platformUserId: claims.sub,
      });
    },
  });
}

module.exports = Object.freeze({
  createMarketplacePlatformPublicJwtVerifierDraft,
});
