"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const { generateKeyPairSync } =
  require("node:crypto");

const {
  createPlatformJwtMigrationVerifierDraft,
} = require(
  "../src/modules/platform/platformJwtMigrationVerifierDraft"
);

const {
  createMarketplacePlatformJwtKeyringDraft,
} = require(
  "../src/modules/marketplace/marketplacePlatformJwtKeyringDraft"
);

const pair = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});

const publicPem = pair.publicKey.export({
  type: "spki",
  format: "pem",
});

const legacySecret =
  "synthetic-platform-legacy-secret-for-tests";

const seconds = 1800000000;
const now = () => seconds * 1000;

const options = {
  publicKeys: { "key-1": publicPem },
  issuer: "storvex-platform",
  audience: "storvex-platform-web",
  now,
};

function legacy(payload = {}) {
  return jwt.sign({
    sub: "owner-ie",
    userId: "owner-ie",
    scope: "PLATFORM",
    tokenType: "PLATFORM_ACCESS",
    iat: seconds,
    ...payload,
  }, legacySecret, {
    algorithm: "HS256",
    expiresIn: "5m",
  });
}

function modern(payload = {}, kid = "key-1") {
  return jwt.sign({
    sub: "owner-ie",
    userId: "owner-ie",
    scope: "PLATFORM",
    tokenType: "PLATFORM_ACCESS",
    iat: seconds,
    ...payload,
  }, pair.privateKey, {
    algorithm: "RS256",
    issuer: options.issuer,
    audience: options.audience,
    keyid: kid,
    expiresIn: "5m",
  });
}

function migration(enabled = true) {
  return createPlatformJwtMigrationVerifierDraft({
    ...options,
    allowLegacyHs256: enabled,
    ...(enabled ? { legacySecret } : {}),
  });
}

test("legacy Platform token works in explicit transition", () => {
  assert.deepEqual(migration().verify(legacy()), {
    platformUserId: "owner-ie",
    credentialVersion: "LEGACY_HS256",
  });
});

test("modern Platform token works in transition", () => {
  assert.deepEqual(migration().verify(modern()), {
    platformUserId: "owner-ie",
    credentialVersion: "RS256",
  });
});

test("legacy token rejected after transition disabled", () => {
  assert.throws(() =>
    migration(false).verify(legacy())
  );
});

test("modern token works after legacy disabled", () => {
  assert.equal(
    migration(false).verify(modern()).credentialVersion,
    "RS256"
  );
});

test("legacy secret required when explicitly enabled", () => {
  assert.throws(() =>
    createPlatformJwtMigrationVerifierDraft({
      ...options,
      allowLegacyHs256: true,
    })
  );
});

test("legacy secret forbidden when disabled", () => {
  assert.throws(() =>
    createPlatformJwtMigrationVerifierDraft({
      ...options,
      allowLegacyHs256: false,
      legacySecret,
    })
  );
});

test("incorrect legacy signature rejected", () => {
  const other = jwt.sign({
    sub: "owner-ie",
    userId: "owner-ie",
    scope: "PLATFORM",
    tokenType: "PLATFORM_ACCESS",
    iat: seconds,
  }, "different-synthetic-secret".repeat(2), {
    algorithm: "HS256",
    expiresIn: "5m",
  });

  assert.throws(() => migration().verify(other));
});

test("wrong token identity rejected", () => {
  assert.throws(() =>
    migration().verify(legacy({
      userId: "other-user",
    }))
  );
});

test("wrong token scope rejected", () => {
  assert.throws(() =>
    migration().verify(legacy({
      scope: "TENANT",
    }))
  );
});

test("unknown modern key ID rejected", () => {
  assert.throws(() =>
    migration().verify(modern({}, "unknown"))
  );
});

test("expired legacy token rejected", () => {
  const token = jwt.sign({
    sub: "owner-ie",
    userId: "owner-ie",
    scope: "PLATFORM",
    tokenType: "PLATFORM_ACCESS",
    iat: seconds - 1000,
    exp: seconds - 500,
  }, legacySecret, {
    algorithm: "HS256",
  });

  assert.throws(() => migration().verify(token));
});

test("approval keyring remains RS256 only", () => {
  const approvalVerifier =
    createMarketplacePlatformJwtKeyringDraft({
      ...options,
      audience: "storvex-marketplace-approval",
    });

  assert.throws(() =>
    approvalVerifier.verify(legacy())
  );
});

test("migration verifier exposes no token signer", () => {
  assert.equal(migration().sign, undefined);
});

test("legacy token with unapproved audience rejected", () => {
  const token = jwt.sign({
    sub: "owner-ie",
    userId: "owner-ie",
    scope: "PLATFORM",
    tokenType: "PLATFORM_ACCESS",
    iat: seconds,
    aud: "storvex-marketplace-approval",
  }, legacySecret, {
    algorithm: "HS256",
    expiresIn: "5m",
  });

  assert.throws(() => migration().verify(token));
});
