"use strict";

const jwt = require("jsonwebtoken");
const { createPrivateKey } = require("node:crypto");

const ID = /^[A-Za-z0-9_-]{1,64}$/;

function deny() {
  throw new Error("PLATFORM_RS256_ISSUER_DENIED");
}

function createPlatformRs256Issuer({
  enabled = false,
  privateKey,
  kid,
  issuer,
  audience,
  ttlSeconds = 3600,
} = {}) {
  if (
    enabled !== true ||
    typeof privateKey !== "string" ||
    typeof kid !== "string" ||
    !ID.test(kid) ||
    typeof issuer !== "string" ||
    !ID.test(issuer) ||
    typeof audience !== "string" ||
    !ID.test(audience) ||
    !Number.isSafeInteger(ttlSeconds) ||
    ttlSeconds < 60 ||
    ttlSeconds > 43200
  ) deny();

  let key;
  try {
    key = createPrivateKey(privateKey);
  } catch {
    deny();
  }

  if (
    key.asymmetricKeyType !== "rsa" ||
    (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048
  ) deny();

  return Object.freeze({
    sign(user) {
      if (
        !user ||
        typeof user !== "object" ||
        typeof user.id !== "string" ||
        !ID.test(user.id) ||
        user.isActive === false
      ) deny();

      return jwt.sign({
        sub: user.id,
        userId: user.id,
        scope: "PLATFORM",
        tokenType: "PLATFORM_ACCESS",
      }, key, {
        algorithm: "RS256",
        keyid: kid,
        issuer,
        audience,
        expiresIn: ttlSeconds,
      });
    },
  });
}

module.exports = Object.freeze({
  createPlatformRs256Issuer,
});
