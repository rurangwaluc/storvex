"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const http = require("node:http");
const jwt = require("jsonwebtoken");
const { generateKeyPairSync } = require("node:crypto");

const prisma = require("../src/config/database");
const authRoutes = require(
  "../src/modules/platform/platform.auth.routes"
);
const {
  requirePlatformAuth,
  requirePlatformRole,
  configurePlatformAuthMigration,
} = require(
  "../src/modules/platform/platform.auth.middleware"
);
const {
  createPlatformJwtMigrationVerifierDraft,
} = require(
  "../src/modules/platform/platformJwtMigrationVerifierDraft"
);
const {
  createPlatformRs256Issuer,
} = require("../src/modules/platform/platformRs256Issuer");

const secret = "synthetic-be03-http-legacy-secret";
const pair = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});

const privateKey = pair.privateKey.export({
  type: "pkcs8",
  format: "pem",
});
const publicKey = pair.publicKey.export({
  type: "spki",
  format: "pem",
});

const identity = {
  id: "be03-http-owner",
  name: "Test Owner",
  email: "owner@example.invalid",
  role: "PLATFORM_OWNER",
  isActive: true,
};

const originalFirst = prisma.platformUser.findFirst;
const originalUnique = prisma.platformUser.findUnique;
const originalSecret = process.env.PLATFORM_JWT_SECRET;

let active = true;
let role = "PLATFORM_OWNER";
let server;
let port;

function currentUser() {
  return active ? { ...identity, role } : null;
}

function legacy() {
  return jwt.sign({
    sub: identity.id,
    userId: identity.id,
    scope: "PLATFORM",
    tokenType: "PLATFORM_ACCESS",
  }, secret, {
    algorithm: "HS256",
    expiresIn: 300,
  });
}

const issuer = createPlatformRs256Issuer({
  enabled: true,
  privateKey,
  kid: "be03-http-key",
  issuer: "storvex-platform",
  audience: "storvex-platform-web",
  ttlSeconds: 300,
});

function modern() {
  return issuer.sign(identity);
}

function migration(allowLegacy) {
  return createPlatformJwtMigrationVerifierDraft({
    publicKeys: { "be03-http-key": publicKey },
    issuer: "storvex-platform",
    audience: "storvex-platform-web",
    allowLegacyHs256: allowLegacy,
    ...(allowLegacy ? { legacySecret: secret } : {}),
  });
}

async function request(route, token) {
  const response = await fetch(
    `http://127.0.0.1:${port}${route}`,
    {
      headers: token
        ? { Authorization: `Bearer ${token}` }
        : {},
      signal: AbortSignal.timeout(3000),
    }
  );

  return {
    status: response.status,
    body: await response.json(),
  };
}

test.before(async () => {
  process.env.PLATFORM_JWT_SECRET = secret;

  prisma.platformUser.findFirst = async () => currentUser();
  prisma.platformUser.findUnique = async () => currentUser();

  const app = express();
  app.use(express.json());
  app.use("/api/platform/auth", authRoutes);

  app.get(
    "/api/platform/owner-check",
    requirePlatformAuth,
    requirePlatformRole("PLATFORM_OWNER"),
    (req, res) => res.json({ id: req.platformUser.id })
  );

  server = http.createServer(app);

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  port = server.address().port;
});

test.after(async () => {
  configurePlatformAuthMigration(null);
  prisma.platformUser.findFirst = originalFirst;
  prisma.platformUser.findUnique = originalUnique;

  if (originalSecret === undefined) {
    delete process.env.PLATFORM_JWT_SECRET;
  } else {
    process.env.PLATFORM_JWT_SECRET = originalSecret;
  }

  if (server) {
    await new Promise(resolve => server.close(resolve));
  }
});

test("default HTTP route accepts existing HS256", async () => {
  configurePlatformAuthMigration(null);
  active = true;

  const result = await request(
    "/api/platform/auth/me",
    legacy()
  );

  assert.equal(result.status, 200);
  assert.equal(result.body.platformUser.id, identity.id);
});

test("default HTTP route rejects RS256 before cutover", async () => {
  configurePlatformAuthMigration(null);

  assert.equal(
    (await request("/api/platform/auth/me", modern())).status,
    401
  );
});

test("HTTP transition accepts both token formats", async () => {
  configurePlatformAuthMigration(migration(true));

  assert.equal(
    (await request("/api/platform/auth/me", legacy())).status,
    200
  );

  assert.equal(
    (await request("/api/platform/auth/me", modern())).status,
    200
  );
});

test("RS256-only HTTP mode works without legacy secret", async () => {
  configurePlatformAuthMigration(migration(false));

  delete process.env.PLATFORM_JWT_SECRET;

  try {
    assert.equal(
      (await request("/api/platform/auth/me", modern())).status,
      200
    );

    assert.equal(
      (await request("/api/platform/auth/me", legacy())).status,
      401
    );
  } finally {
    process.env.PLATFORM_JWT_SECRET = secret;
  }
});

test("inactive Platform user is rejected", async () => {
  configurePlatformAuthMigration(migration(true));
  active = false;

  try {
    assert.equal(
      (await request("/api/platform/auth/me", modern())).status,
      401
    );
  } finally {
    active = true;
  }
});

test("owner-only HTTP route denies demoted user", async () => {
  configurePlatformAuthMigration(migration(true));
  role = "PLATFORM_SUPPORT";

  try {
    assert.equal(
      (await request("/api/platform/owner-check", modern())).status,
      403
    );
  } finally {
    role = "PLATFORM_OWNER";
  }
});

test("owner-only HTTP route accepts active owner", async () => {
  configurePlatformAuthMigration(migration(true));

  assert.equal(
    (await request("/api/platform/owner-check", modern())).status,
    200
  );
});

test("missing token is rejected through actual router", async () => {
  assert.equal(
    (await request("/api/platform/auth/me", null)).status,
    401
  );
});

test("rollback restores legacy HTTP sessions", async () => {
  configurePlatformAuthMigration(migration(true));
  configurePlatformAuthMigration(null);

  assert.equal(
    (await request("/api/platform/auth/me", legacy())).status,
    200
  );

  assert.equal(
    (await request("/api/platform/auth/me", modern())).status,
    401
  );
});
