"use strict";

// One immutable snapshot: a trusted installation updates both sides in one turn.
let active = Object.freeze({ issuer: null, verifier: null });

function validate(issuer, verifier) {
  if (issuer !== null && (!issuer || typeof issuer.sign !== "function"))
    throw new TypeError("PLATFORM_ISSUER_CONFIG_INVALID");
  if (verifier !== null && (!verifier || typeof verifier.verify !== "function"))
    throw new TypeError("PLATFORM_AUTH_MIGRATION_CONFIG_INVALID");
}
function installPlatformJwtMigrationPair(issuer, verifier) {
  validate(issuer, verifier);
  active = Object.freeze({ issuer, verifier });
}
// Existing test-only and trusted startup hooks retain their public contracts.
function setPlatformJwtMigrationIssuer(issuer) {
  validate(issuer, active.verifier);
  active = Object.freeze({ issuer, verifier: active.verifier });
}
function setPlatformJwtMigrationVerifier(verifier) {
  validate(active.issuer, verifier);
  active = Object.freeze({ issuer: active.issuer, verifier });
}
function getPlatformJwtMigrationState() { return active; }
module.exports = Object.freeze({
  installPlatformJwtMigrationPair,
  setPlatformJwtMigrationIssuer,
  setPlatformJwtMigrationVerifier,
  getPlatformJwtMigrationState,
});
