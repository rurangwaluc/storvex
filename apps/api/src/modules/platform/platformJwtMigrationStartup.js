"use strict";

const {
  createPlatformRs256Issuer,
} = require("./platformRs256Issuer");

const {
  createPlatformJwtMigrationVerifierDraft,
} = require("./platformJwtMigrationVerifierDraft");

const {
  configurePlatformTokenIssuance,
} = require("./platform.auth.controller");

const {
  configurePlatformAuthMigration,
} = require("./platform.auth.middleware");

function deny() {
  throw new Error("PLATFORM_MIGRATION_STARTUP_DENIED");
}

/*
 * Explicit trusted startup configuration.
 *
 * Not called automatically from process.env or HTTP requests.
 *
 * Verification is installed before RS256 issuance.
 * Invalid configuration never enables partial migration.
 */
function configurePlatformJwtMigration({
  enabled = false,
  issuer,
  verifier,
  mode = "legacy",
} = {}) {
  if (enabled !== true) {
    if (
      enabled !== false ||
      issuer !== undefined ||
      verifier !== undefined ||
      mode !== "legacy"
    ) {
      deny();
    }

    configurePlatformTokenIssuance(null);
    configurePlatformAuthMigration(null);

    return Object.freeze({ mode: "legacy" });
  }

  if (!["transition", "rs256-only"].includes(mode)) {
    deny();
  }

  if (
    !issuer ||
    typeof issuer !== "object" ||
    !verifier ||
    typeof verifier !== "object"
  ) {
    deny();
  }

  let trustedIssuer;
  let trustedVerifier;

  try {
    trustedIssuer = createPlatformRs256Issuer({
      ...issuer,
      enabled: true,
    });

    trustedVerifier =
      createPlatformJwtMigrationVerifierDraft({
        ...verifier,
        allowLegacyHs256: mode === "transition",
      });
  } catch {
    deny();
  }

  // Prove that the configured verifier accepts the actual signing key
  // before modifying either active authentication component.
  try {
    const probeId = "be03-preflight";
    const probe = trustedIssuer.sign({
      id: probeId,
      isActive: true,
    });

    const verified = trustedVerifier.verify(probe);

    if (
      !verified ||
      verified.platformUserId !== probeId ||
      verified.credentialVersion !== "RS256"
    ) {
      deny();
    }
  } catch {
    deny();
  }

  try {
    configurePlatformAuthMigration(trustedVerifier);
    configurePlatformTokenIssuance(trustedIssuer);
  } catch {
    configurePlatformTokenIssuance(null);
    configurePlatformAuthMigration(null);
    deny();
  }

  return Object.freeze({ mode });
}

module.exports = Object.freeze({
  configurePlatformJwtMigration,
});
