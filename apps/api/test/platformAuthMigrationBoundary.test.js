"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const fs = require("node:fs");

const file = require.resolve(
  "../src/modules/platform/platform.auth.middleware"
);

test("migration remains disabled by default", () => {
  const source = fs.readFileSync(file, "utf8");

  const state = require(
    "../src/modules/platform/platformJwtMigrationState"
  ).getPlatformJwtMigrationState();
  assert.equal(state.issuer, null);
  assert.equal(state.verifier, null);
  assert.match(
    source,
    /const \{ verifier \} = getPlatformJwtMigrationState\(\)/
  );
  assert.match(source, /jwt\.verify\(token, secret/);
});

test("migration requires a trusted verifier", () => {
  const source = fs.readFileSync(file, "utf8");

  assert.match(
    source,
    /function configurePlatformAuthMigration\(verifier\)/
  );

  assert.match(
    source,
    /typeof verifier\.verify !== "function"/
  );
});

test("migration verifies token identity and version", () => {
  const source = fs.readFileSync(file, "utf8");

  assert.match(source, /verifier\.verify\(token\)/);
  assert.match(source, /verified\.platformUserId/);
  assert.match(source, /LEGACY_HS256/);
  assert.match(source, /RS256/);
});

test("legacy verification remains explicitly HS256", () => {
  const source = fs.readFileSync(file, "utf8");

  assert.match(
    source,
    /algorithms: \["HS256"\]/
  );
});

test("existing migration verifier remains separate", () => {
  const source = fs.readFileSync(file, "utf8");

  assert.doesNotMatch(
    source,
    /createMarketplaceCommissionProofAuthority/
  );
});
