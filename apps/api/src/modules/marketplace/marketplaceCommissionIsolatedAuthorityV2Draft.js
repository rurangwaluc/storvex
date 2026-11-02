"use strict";

const {
  createMarketplacePlatformJwtKeyringDraft,
} = require("./marketplacePlatformJwtKeyringDraft");

const {
  createMarketplaceCommissionPublicKeyProofAuthorityV2Draft,
} = require("./marketplaceCommissionPublicKeyProofAuthorityV2Draft");

/*
 * Configuration boundary, not a service isolation claim.
 *
 * Requires public JWT verification keys and an independent
 * V2 proof-signing key. No Platform JWT signing credential,
 * legacy fallback secret or environment access.
 */
function createMarketplaceCommissionIsolatedAuthorityV2Draft({
  publicKeys,
  issuer,
  audience,
  proofSigningKey,
  reader,
  now = () => Date.now(),
} = {}) {
  const tokenVerifier =
    createMarketplacePlatformJwtKeyringDraft({
      publicKeys,
      issuer,
      audience,
      now,
    });

  return createMarketplaceCommissionPublicKeyProofAuthorityV2Draft({
    tokenVerifier,
    proofSigningKey,
    reader,
    now,
  });
}

module.exports = Object.freeze({
  createMarketplaceCommissionIsolatedAuthorityV2Draft,
});
