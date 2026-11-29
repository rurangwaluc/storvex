"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { generateKeyPairSync } = require("node:crypto");

const prisma = require("../src/config/database");
const { loginProtection } = require(
  "../src/lib/security/loginProtection"
);

const controller = require(
  "../src/modules/platform/platform.auth.controller"
);
const authRoutes = require(
  "../src/modules/platform/platform.auth.routes"
);
const {
  configurePlatformAuthMigration,
} = require(
  "../src/modules/platform/platform.auth.middleware"
);
const {
  createPlatformRs256Issuer,
} = require("../src/modules/platform/platformRs256Issuer");
const {
  createPlatformJwtMigrationVerifierDraft,
} = require(
  "../src/modules/platform/platformJwtMigrationVerifierDraft"
);

const password = "synthetic-strong-password";
const secret = "synthetic-platform-legacy-key-for-be03";

const pair = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});

const privateKey = pair.privateKey.export({
  format: "pem",
  type: "pkcs8",
});

const publicKey = pair.publicKey.export({
  format: "pem",
  type: "spki",
});

const user = {
  id: "be03-login-owner",
  email: "owner@example.invalid",
  name: "Test Platform Owner",
  role: "PLATFORM_OWNER",
  isActive: true,
  passwordHash: bcrypt.hashSync(password, 8),
};

const originals = {
  findUnique: prisma.platformUser.findUnique,
  findFirst: prisma.platformUser.findFirst,
  update: prisma.platformUser.update,
  begin: loginProtection.begin,
  failed: loginProtection.failed,
  succeeded: loginProtection.succeeded,
  cancelled: loginProtection.cancelled,
  secret: process.env.PLATFORM_JWT_SECRET,
  ownerOtpEnabled: process.env.PLATFORM_OWNER_OTP_ENABLED,
};

const modernIssuer = createPlatformRs256Issuer({
  enabled: true,
  privateKey,
  kid: "be03-login-key",
  issuer: "storvex-platform",
  audience: "storvex-platform-web",
  ttlSeconds: 300,
});

function migration(allowLegacyHs256) {
  return createPlatformJwtMigrationVerifierDraft({
    publicKeys: {
      "be03-login-key": publicKey,
    },
    issuer: "storvex-platform",
    audience: "storvex-platform-web",
    allowLegacyHs256,
    ...(allowLegacyHs256
      ? { legacySecret: secret }
      : {}),
  });
}

let server;
let baseUrl;
let active = true;

async function request(method, endpoint, body, token) {
  const res = await fetch(baseUrl + endpoint, {
    method,
    headers: {
      ...(body ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(5000),
  });

  return {
    status: res.status,
    body: await res.json(),
  };
}

async function login(pass = password) {
  return request(
    "POST",
    "/api/platform/auth/login",
    { email: user.email, password: pass }
  );
}

async function me(token) {
  return request(
    "GET",
    "/api/platform/auth/me",
    null,
    token
  );
}

test.before(async () => {
  process.env.PLATFORM_JWT_SECRET = secret;
  process.env.PLATFORM_OWNER_OTP_ENABLED = "false";

  prisma.platformUser.findUnique = async () =>
    active ? { ...user } : { ...user, isActive: false };

  prisma.platformUser.findFirst = async () =>
    active ? { ...user } : null;

  prisma.platformUser.update = async () => ({ ...user });

  loginProtection.begin = async () => ({ id: "synthetic" });
  loginProtection.failed = async () => {};
  loginProtection.succeeded = async () => {};
  loginProtection.cancelled = async () => {};

  const app = express();
  app.use(express.json());
  app.use("/api/platform/auth", authRoutes);

  server = app.listen(0, "127.0.0.1");

  await new Promise(resolve =>
    server.listening
      ? resolve()
      : server.once("listening", resolve)
  );

  baseUrl =
    `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  controller.configurePlatformTokenIssuance(null);
  configurePlatformAuthMigration(null);

  prisma.platformUser.findUnique = originals.findUnique;
  prisma.platformUser.findFirst = originals.findFirst;
  prisma.platformUser.update = originals.update;

  loginProtection.begin = originals.begin;
  loginProtection.failed = originals.failed;
  loginProtection.succeeded = originals.succeeded;
  loginProtection.cancelled = originals.cancelled;

  if (originals.secret === undefined) {
    delete process.env.PLATFORM_JWT_SECRET;
  } else {
    process.env.PLATFORM_JWT_SECRET = originals.secret;
  }
  if (originals.ownerOtpEnabled === undefined) {
    delete process.env.PLATFORM_OWNER_OTP_ENABLED;
  } else {
    process.env.PLATFORM_OWNER_OTP_ENABLED = originals.ownerOtpEnabled;
  }

  if (server) {
    await new Promise(resolve => server.close(resolve));
  }
});

test("default password login issues usable HS256 session", async () => {
  controller.configurePlatformTokenIssuance(null);
  configurePlatformAuthMigration(null);

  const result = await login();

  assert.equal(result.status, 200);

  const header = jwt.decode(result.body.token, {
    complete: true,
  });

  assert.equal(header.header.alg, "HS256");

  assert.equal(
    (await me(result.body.token)).status,
    200
  );
});

test("incorrect password is denied", async () => {
  const result = await login("incorrect-password");

  assert.equal(result.status, 401);
  assert.equal(
    result.body.code,
    "PLATFORM_INVALID_CREDENTIALS"
  );
});

test("inactive account cannot sign in", async () => {
  active = false;

  try {
    assert.equal((await login()).status, 401);
  } finally {
    active = true;
  }
});

test("controlled RS256 transition works through login and me", async () => {
  configurePlatformAuthMigration(migration(true));

  const legacy = await login();
  assert.equal(legacy.status, 200);

  controller.configurePlatformTokenIssuance(modernIssuer);

  try {
    const modern = await login();
    assert.equal(modern.status, 200);

    const header = jwt.decode(modern.body.token, {
      complete: true,
    });

    assert.equal(header.header.alg, "RS256");
    assert.equal(header.header.kid, "be03-login-key");

    assert.equal((await me(modern.body.token)).status, 200);
    assert.equal((await me(legacy.body.token)).status, 200);
  } finally {
    controller.configurePlatformTokenIssuance(null);
  }
});

test("RS256-only verification denies retired HS256", async () => {
  configurePlatformAuthMigration(migration(true));

  const legacy = await login();

  configurePlatformAuthMigration(migration(false));
  controller.configurePlatformTokenIssuance(modernIssuer);

  try {
    const modern = await login();

    assert.equal(modern.status, 200);
    assert.equal((await me(modern.body.token)).status, 200);
    assert.equal((await me(legacy.body.token)).status, 401);
  } finally {
    controller.configurePlatformTokenIssuance(null);
  }
});

test("rollback restores HS256 login and verification", async () => {
  controller.configurePlatformTokenIssuance(null);
  configurePlatformAuthMigration(null);

  const result = await login();

  assert.equal(result.status, 200);
  assert.equal(
    jwt.decode(result.body.token, { complete: true }).header.alg,
    "HS256"
  );
  assert.equal((await me(result.body.token)).status, 200);
});

test("missing session token is rejected", async () => {
  assert.equal((await me(null)).status, 401);
});
