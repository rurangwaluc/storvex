"use strict";

const jwt = require("jsonwebtoken");
const { createPublicKey } = require("node:crypto");

const ID = /^[A-Za-z0-9_-]{1,64}$/;

function deny() {
  const error = new Error(
    "STORVEX_PLATFORM_KEYRING_DENIED"
  );
  error.code = "STORVEX_PLATFORM_KEYRING_DENIED";
  throw error;
}

/*
 * Draft only. Public keys exclusively.
 * JWT private signing keys must never enter this module.
 * Requires explicit issuer, audience and key ID.
 * Existing Platform sessions are NOT migrated.
 */
function createMarketplacePlatformJwtKeyringDraft({
  publicKeys,
  issuer,
  audience,
  now = () => Date.now(),
} = {}) {
  if (
    !publicKeys ||
    typeof publicKeys !== "object" ||
    Array.isArray(publicKeys) ||
    !Object.keys(publicKeys).length ||
    Object.keys(publicKeys).length > 4 ||
    typeof issuer !== "string" ||
    !ID.test(issuer) ||
    typeof audience !== "string" ||
    !ID.test(audience) ||
    typeof now !== "function"
  ) {
    deny();
  }

  const trusted = new Map();

  try {
    for (const [kid, pem] of Object.entries(publicKeys)) {
      if (
        !ID.test(kid) ||
        typeof pem !== "string" ||
        !pem.startsWith("-----BEGIN PUBLIC KEY-----")
      ) {
        deny();
      }

      const key = createPublicKey(pem);

      if (
        key.asymmetricKeyType !== "rsa" ||
        (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048
      ) {
        deny();
      }

      trusted.set(kid, key);
    }
  } catch {
    deny();
  }

  return Object.freeze({
    verify(token) {
      if (
        typeof token !== "string" ||
        !token ||
        token.length > 8192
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

      let decoded;
      try {
        decoded = jwt.decode(token, { complete: true });
      } catch {
        deny();
      }

      const header = decoded?.header;

      if (
        !header ||
        header.alg !== "RS256" ||
        typeof header.kid !== "string" ||
        !trusted.has(header.kid)
      ) {
        deny();
      }

      let claims;

      try {
        claims = jwt.verify(
          token,
          trusted.get(header.kid),
          {
            algorithms: ["RS256"],
            issuer,
            audience,
            clockTimestamp: Math.floor(time / 1000),
            maxAge: "12h",
          }
        );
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

      return Object.freeze({
        platformUserId: claims.sub,
      });
    },
  });
}

module.exports = Object.freeze({
  createMarketplacePlatformJwtKeyringDraft,
});
