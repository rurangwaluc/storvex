"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const { generateKeyPairSync } = require("node:crypto");

const prisma = require("../src/config/database");

const {
  requirePlatformAuth,
  configurePlatformAuthMigration,
} = require("../src/modules/platform/platform.auth.middleware");

const {
  createPlatformJwtMigrationVerifierDraft,
} = require("../src/modules/platform/platformJwtMigrationVerifierDraft");

const secret = "synthetic-platform-session-secret-for-tests";
const previousSecret = process.env.PLATFORM_JWT_SECRET;

const pair = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});

const publicKey = pair.publicKey.export({
  type: "spki",
  format: "pem",
});

const user = {
  id: "test-owner",
  role: "OWNER",
  isActive: true,
};

const originalFindFirst = prisma.platformUser.findFirst;

function legacy() {
  return jwt.sign({
    sub: user.id,
    userId: user.id,
    scope: "PLATFORM",
    tokenType: "PLATFORM_ACCESS",
  }, secret, {
    algorithm: "HS256",
    expiresIn: "5m",
  });
}

function modern() {
  return jwt.sign({
    sub: user.id,
    userId: user.id,
    scope: "PLATFORM",
    tokenType: "PLATFORM_ACCESS",
  }, pair.privateKey, {
    algorithm: "RS256",
    issuer: "storvex-platform",
    audience: "storvex-platform-web",
    keyid: "key-1",
    expiresIn: "5m",
  });
}

function verifier(allowLegacyHs256) {
  return createPlatformJwtMigrationVerifierDraft({
    publicKeys: { "key-1": publicKey },
    issuer: "storvex-platform",
    audience: "storvex-platform-web",
    allowLegacyHs256,
    ...(allowLegacyHs256 ? { legacySecret: secret } : {}),
  });
}

async function invoke(token) {
  let status = 200;
  let body = null;
  let nextCalled = false;

  const req = {
    headers: token
      ? { authorization: `Bearer ${token}` }
      : {},
  };

  const res = {
    status(value) {
      status = value;
      return this;
    },
    json(value) {
      body = value;
      return this;
    },
  };

  await requirePlatformAuth(req, res, () => {
    nextCalled = true;
  });

  return { status, body, nextCalled, req };
}

test.before(() => {
  process.env.PLATFORM_JWT_SECRET = secret;

  prisma.platformUser.findFirst = async () => user;
});

test.after(() => {
  configurePlatformAuthMigration(null);
  prisma.platformUser.findFirst = originalFindFirst;

  if (previousSecret === undefined) {
    delete process.env.PLATFORM_JWT_SECRET;
  } else {
    process.env.PLATFORM_JWT_SECRET = previousSecret;
  }
});

test("existing HS256 session succeeds by default", async () => {
  configurePlatformAuthMigration(null);

  const result = await invoke(legacy());

  assert.equal(result.nextCalled, true);
  assert.equal(result.req.platformUser.id, user.id);
});

test("RS256 token is denied before migration", async () => {
  configurePlatformAuthMigration(null);

  const result = await invoke(modern());

  assert.equal(result.status, 401);
  assert.equal(result.body.code, "PLATFORM_TOKEN_INVALID");
});

test("transition accepts legacy and modern tokens", async () => {
  configurePlatformAuthMigration(verifier(true));

  assert.equal((await invoke(legacy())).nextCalled, true);
  assert.equal((await invoke(modern())).nextCalled, true);
});

test("RS256-only mode rejects legacy sessions", async () => {
  configurePlatformAuthMigration(verifier(false));

  const result = await invoke(legacy());

  assert.equal(result.status, 401);
  assert.equal(result.body.code, "PLATFORM_TOKEN_INVALID");

  assert.equal((await invoke(modern())).nextCalled, true);
});

test("inactive user is denied after valid token", async () => {
  configurePlatformAuthMigration(verifier(true));

  prisma.platformUser.findFirst = async () => null;

  const result = await invoke(modern());

  assert.equal(result.status, 401);
  assert.equal(result.body.code, "PLATFORM_USER_NOT_ALLOWED");

  prisma.platformUser.findFirst = async () => user;
});

test("invalid token and missing token are denied", async () => {
  configurePlatformAuthMigration(verifier(true));

  assert.equal(
    (await invoke("invalid-token")).status,
    401
  );

  assert.equal(
    (await invoke(null)).body.code,
    "PLATFORM_TOKEN_REQUIRED"
  );
});

test("rollback restores existing HS256 behavior", async () => {
  configurePlatformAuthMigration(verifier(true));
  configurePlatformAuthMigration(null);

  assert.equal((await invoke(legacy())).nextCalled, true);
  assert.equal((await invoke(modern())).status, 401);
});
