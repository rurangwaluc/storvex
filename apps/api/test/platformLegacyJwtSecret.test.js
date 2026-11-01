"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const jwt = require("jsonwebtoken");

const {
  getPlatformLegacyJwtSecret,
} = require("../src/modules/platform/platformLegacyJwtSecret");

const platformDir = path.join(
  __dirname, "../src/modules/platform"
);

const issuer = fs.readFileSync(
  path.join(platformDir, "platform.auth.controller.js"),
  "utf8"
);

const middleware = fs.readFileSync(
  path.join(platformDir, "platform.auth.middleware.js"),
  "utf8"
);

const secret = "synthetic-platform-key-for-compatibility-tests";

test("dedicated Platform secret takes priority", () => {
  assert.equal(
    getPlatformLegacyJwtSecret({
      PLATFORM_JWT_SECRET: "platform-only",
      JWT_SECRET: "generic",
      ACCESS_TOKEN_SECRET: "access",
      AUTH_SECRET: "auth",
    }),
    "platform-only"
  );
});

test("existing supported fallback order is preserved", () => {
  assert.equal(
    getPlatformLegacyJwtSecret({
      JWT_SECRET: "generic",
      ACCESS_TOKEN_SECRET: "access",
      AUTH_SECRET: "auth",
    }),
    "generic"
  );

  assert.equal(
    getPlatformLegacyJwtSecret({
      ACCESS_TOKEN_SECRET: "access",
      AUTH_SECRET: "auth",
    }),
    "access"
  );

  assert.equal(
    getPlatformLegacyJwtSecret({
      AUTH_SECRET: "auth",
    }),
    "auth"
  );
});

test("Better Auth secret cannot silently sign Platform tokens", () => {
  assert.equal(
    getPlatformLegacyJwtSecret({
      BETTER_AUTH_SECRET: "other-auth-system-secret",
    }),
    null
  );
});

test("missing Platform signing configuration fails closed", () => {
  assert.equal(getPlatformLegacyJwtSecret({}), null);
  assert.equal(getPlatformLegacyJwtSecret(null), null);
});

test("issuer and middleware use identical secret resolution", () => {
  assert.match(
    issuer,
    /require\("\.\/platformLegacyJwtSecret"\)/
  );

  assert.match(
    middleware,
    /require\("\.\/platformLegacyJwtSecret"\)/
  );

  assert.match(
    issuer,
    /return getPlatformLegacyJwtSecret\(\)/
  );

  assert.match(
    middleware,
    /return getPlatformLegacyJwtSecret\(\)/
  );
});

test("existing verifier explicitly allows HS256 only", () => {
  assert.match(
    middleware,
    /jwt\.verify\(token, secret, \{\s*algorithms: \["HS256"\]/
  );
});

test("legacy signed token validates with shared secret", () => {
  const token = jwt.sign(
    {
      sub: "test-owner",
      userId: "test-owner",
      scope: "PLATFORM",
      tokenType: "PLATFORM_ACCESS",
    },
    getPlatformLegacyJwtSecret({
      PLATFORM_JWT_SECRET: secret,
    }),
    {
      algorithm: "HS256",
      expiresIn: "5m",
    }
  );

  const result = jwt.verify(token, secret, {
    algorithms: ["HS256"],
  });

  assert.equal(result.sub, "test-owner");
  assert.equal(result.scope, "PLATFORM");
});

test("existing verifier does not accept HS384", () => {
  const token = jwt.sign(
    { sub: "test-owner" },
    secret,
    { algorithm: "HS384" }
  );

  assert.throws(() =>
    jwt.verify(token, secret, {
      algorithms: ["HS256"],
    })
  );
});

test("existing verifier does not accept unsigned JWT", () => {
  const token = jwt.sign(
    { sub: "test-owner" },
    "",
    { algorithm: "none" }
  );

  assert.throws(() =>
    jwt.verify(token, secret, {
      algorithms: ["HS256"],
    })
  );
});
