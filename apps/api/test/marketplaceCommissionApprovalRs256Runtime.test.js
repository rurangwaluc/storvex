"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const source = fs.readFileSync(path.join(__dirname, "../src/modules/marketplace/marketplaceCommissionApprovalRs256Runtime.js"), "utf8");
test("RS256 runtime uses public-key verifier, not legacy symmetric authority", () => {
  assert.match(source, /createMarketplacePlatformPublicJwtVerifierDraft/);
  assert.match(source, /createMarketplaceCommissionPublicKeyProofAuthorityV2Draft/);
  assert.doesNotMatch(source, /platformJwtSecret/);
});
test("RS256 runtime remains unmounted and finances disabled", () => {
  assert.match(source, /mounted:\s*false/);
  assert.match(source, /financialOperationsEnabled:\s*false/);
  assert.doesNotMatch(source, /process\.env/);
});
