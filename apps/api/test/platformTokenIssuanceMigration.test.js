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
  assert.match(controller, /let migrationIssuer = null/);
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
    /if \(migrationIssuer\) \{\s*return migrationIssuer\.sign\(user\);/
  );
});

test("middleware retains separate migration verifier", () => {
  assert.match(middleware, /let migrationVerifier = null/);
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
