"use strict";

/*
 * Existing Platform HS256 session compatibility only.
 *
 * Both the login issuer and middleware MUST resolve
 * exactly the same signing secret.
 *
 * This module does not configure RS256, commission
 * approval, or marketplace financial authorization.
 *
 * BETTER_AUTH_SECRET is intentionally excluded:
 * cross-subsystem signing secrets must not silently
 * become Platform authentication credentials.
 */

function getPlatformLegacyJwtSecret(
  env = process.env
) {
  if (!env || typeof env !== "object") {
    return null;
  }

  for (const name of [
    "PLATFORM_JWT_SECRET",
    "JWT_SECRET",
    "ACCESS_TOKEN_SECRET",
    "AUTH_SECRET",
  ]) {
    const value = env[name];

    if (typeof value === "string" && value.length > 0) {
      return value;
    }
  }

  return null;
}

module.exports = Object.freeze({
  getPlatformLegacyJwtSecret,
});
