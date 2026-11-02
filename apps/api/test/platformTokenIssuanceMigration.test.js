"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const controller = fs.readFileSync(
  require.resolve(
    "../src/modules/platform/platform.auth.controller"
  ),
  "utf8"
);

const middleware = fs.readFileSync(
  require.resolve(
    "../src/modules/platform/platform.auth.middleware"
  ),
  "utf8"
);

test("existing HS256 issuance remains the default", () => {
  const state = require(
    "../src/modules/platform/platformJwtMigrationState"
  ).getPlatformJwtMigrationState();
  assert.equal(state.issuer, null);
  assert.equal(state.verifier, null);
  assert.match(
    controller,
    /const \{ issuer \} = getPlatformJwtMigrationState\(\)/
  );
  assert.match(controller, /return jwt\.sign\(/);
  assert.match(controller, /const secret = getJwtSecret\(\)/);
});

test("migration requires trusted issuer configuration", () => {
  assert.match(
    controller,
    /function configurePlatformTokenIssuance\(issuer\)/
  );

  assert.match(
    controller,
    /typeof issuer\.sign !== "function"/
  );
});

test("configured issuer is used only when present", () => {
  assert.match(
    controller,
    /if \(issuer\) \{\s*return issuer\.sign\(user\);/
  );
});

test("middleware retains separate migration verifier", () => {
  assert.match(
    middleware,
    /const \{ verifier \} = getPlatformJwtMigrationState\(\)/
  );
  assert.match(
    middleware,
    /configurePlatformAuthMigration/
  );
});

test("no automatic environment-based migration activation", () => {
  assert.doesNotMatch(
    controller,
    /process\.env\.PLATFORM_RS256_ENABLED/
  );

  assert.doesNotMatch(
    controller,
    /process\.env\.PLATFORM_JWT_MIGRATION_ENABLED/
  );
});
