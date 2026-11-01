"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { generateKeyPairSync } = require("node:crypto");
const jwt = require("jsonwebtoken");

const {
  createPlatformRs256Issuer,
} = require("../src/modules/platform/platformRs256Issuer");

const {
  createPlatformJwtMigrationVerifierDraft,
} = require("../src/modules/platform/platformJwtMigrationVerifierDraft");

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

const legacySecret =
  "synthetic-be03-platform-secret-for-compatibility";

const options = {
  enabled: true,
  privateKey,
  kid: "be03-test-key",
  issuer: "storvex-platform",
  audience: "storvex-platform-web",
  ttlSeconds: 300,
};

function verifier(legacy) {
  return createPlatformJwtMigrationVerifierDraft({
    publicKeys: {
      "be03-test-key": publicKey,
    },
    issuer: options.issuer,
    audience: options.audience,
    allowLegacyHs256: legacy,
    ...(legacy ? { legacySecret } : {}),
  });
}

function legacyToken() {
  return jwt.sign({
    sub: "platform-owner",
    userId: "platform-owner",
    scope: "PLATFORM",
    tokenType: "PLATFORM_ACCESS",
  }, legacySecret, {
    algorithm: "HS256",
    expiresIn: 300,
  });
}

test("new issuer is disabled by default", () => {
  assert.throws(() =>
    createPlatformRs256Issuer({
      ...options,
      enabled: false,
    })
  );
});

test("synthetic RS256 token is accepted by existing verifier", () => {
  const issuer = createPlatformRs256Issuer(options);
  const token = issuer.sign({
    id: "platform-owner",
    isActive: true,
  });

  assert.deepEqual(verifier(false).verify(token), {
    platformUserId: "platform-owner",
    credentialVersion: "RS256",
  });
});

test("transition accepts legacy and RS256 sessions", () => {
  const token = createPlatformRs256Issuer(options)
    .sign({ id: "platform-owner" });

  assert.equal(
    verifier(true).verify(token).credentialVersion,
    "RS256"
  );

  assert.equal(
    verifier(true).verify(legacyToken()).credentialVersion,
    "LEGACY_HS256"
  );
});

test("retired legacy acceptance rejects HS256", () => {
  assert.throws(() =>
    verifier(false).verify(legacyToken())
  );
});

test("inactive identity cannot receive an RS256 token", () => {
  assert.throws(() =>
    createPlatformRs256Issuer(options).sign({
      id: "platform-owner",
      isActive: false,
    })
  );
});

test("invalid signing key and unsafe TTL fail closed", () => {
  assert.throws(() =>
    createPlatformRs256Issuer({
      ...options,
      privateKey: publicKey,
    })
  );

  assert.throws(() =>
    createPlatformRs256Issuer({
      ...options,
      ttlSeconds: 86400,
    })
  );
});

test("issuer cannot produce an approval-authority token", () => {
  const token = createPlatformRs256Issuer(options)
    .sign({ id: "platform-owner" });

  const approvalVerifier =
    createPlatformJwtMigrationVerifierDraft({
      publicKeys: {
        "be03-test-key": publicKey,
      },
      issuer: options.issuer,
      audience: "storvex-marketplace-approval",
      allowLegacyHs256: false,
    });

  assert.throws(() => approvalVerifier.verify(token));
});
