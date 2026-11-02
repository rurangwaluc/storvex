"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const {
  generateKeyPairSync,
} = require("node:crypto");

const {
  configurePlatformJwtMigration,
} = require(
  "../src/modules/platform/platformJwtMigrationStartup"
);

const {
  createPlatformJwtMigrationVerifierDraft,
} = require(
  "../src/modules/platform/platformJwtMigrationVerifierDraft"
);

const keys = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});

const privateKey = keys.privateKey.export({
  format: "pem",
  type: "pkcs8",
});

const publicKey = keys.publicKey.export({
  format: "pem",
  type: "spki",
});

const legacySecret =
  "be03-synthetic-legacy-key-long-enough-for-tests";

const issuer = {
  privateKey,
  kid: "be03-startup-key",
  issuer: "storvex-platform",
  audience: "storvex-platform-web",
  ttlSeconds: 300,
};

const verifier = {
  publicKeys: {
    "be03-startup-key": publicKey,
  },
  issuer: "storvex-platform",
  audience: "storvex-platform-web",
};

test.afterEach(() => {
  configurePlatformJwtMigration();
});

test("migration starts disabled", () => {
  assert.deepEqual(
    configurePlatformJwtMigration(),
    { mode: "legacy" }
  );
});

test("invalid mode cannot activate migration", () => {
  assert.throws(() => {
    configurePlatformJwtMigration({
      enabled: true,
      issuer,
      verifier,
      mode: "unsafe",
    });
  });
});

test("missing private signing key fails closed", () => {
  assert.throws(() => {
    configurePlatformJwtMigration({
      enabled: true,
      issuer: {
        ...issuer,
        privateKey: undefined,
      },
      verifier,
      mode: "rs256-only",
    });
  });
});

test("invalid public verifier fails closed", () => {
  assert.throws(() => {
    configurePlatformJwtMigration({
      enabled: true,
      issuer,
      verifier: {
        ...verifier,
        publicKeys: {},
      },
      mode: "rs256-only",
    });
  });
});

test("transition requires explicit legacy credential", () => {
  assert.throws(() => {
    configurePlatformJwtMigration({
      enabled: true,
      issuer,
      verifier,
      mode: "transition",
    });
  });
});

test("RS256-only rejects unnecessary legacy secret", () => {
  assert.throws(() => {
    configurePlatformJwtMigration({
      enabled: true,
      issuer,
      verifier: {
        ...verifier,
        legacySecret,
      },
      mode: "rs256-only",
    });
  });
});

test("valid RS256-only configuration is accepted", () => {
  assert.deepEqual(
    configurePlatformJwtMigration({
      enabled: true,
      issuer,
      verifier,
      mode: "rs256-only",
    }),
    { mode: "rs256-only" }
  );
});

test("valid bounded transition configuration is accepted", () => {
  assert.deepEqual(
    configurePlatformJwtMigration({
      enabled: true,
      issuer,
      verifier: {
        ...verifier,
        legacySecret,
      },
      mode: "transition",
    }),
    { mode: "transition" }
  );
});

test("RS256 verifier rejects HS256 in retirement mode", () => {
  const modernVerifier =
    createPlatformJwtMigrationVerifierDraft({
      ...verifier,
      allowLegacyHs256: false,
    });

  const token = jwt.sign({
    sub: "platform-owner",
    userId: "platform-owner",
    scope: "PLATFORM",
    tokenType: "PLATFORM_ACCESS",
  }, legacySecret, {
    algorithm: "HS256",
    expiresIn: 300,
  });

  assert.throws(() => modernVerifier.verify(token));
});

test("invalid configuration cannot silently enable migration", () => {
  assert.throws(() => {
    configurePlatformJwtMigration({
      enabled: true,
      issuer,
      verifier,
      mode: "transition",
    });
  });

  assert.deepEqual(
    configurePlatformJwtMigration(),
    { mode: "legacy" }
  );
});


test("mismatched RS256 signing and verification keys fail preflight", () => {
  const other = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });

  const wrongPublicKey = other.publicKey.export({
    format: "pem",
    type: "spki",
  });

  assert.throws(() => {
    configurePlatformJwtMigration({
      enabled: true,
      issuer,
      verifier: {
        ...verifier,
        publicKeys: {
          "be03-startup-key": wrongPublicKey,
        },
      },
      mode: "rs256-only",
    });
  }, /PLATFORM_MIGRATION_STARTUP_DENIED/);
});


// BE03_SHARED_STATE_ACCEPTANCE
const {
  getPlatformJwtMigrationState,
} = require("../src/modules/platform/platformJwtMigrationState");

function assertWorkingPair(snapshot) {
  const user = { id: "be03-owner", isActive: true };
  const verified = snapshot.verifier.verify(snapshot.issuer.sign(user));
  assert.equal(verified.platformUserId, user.id);
  assert.equal(verified.credentialVersion, "RS256");
}

test("failed reconfiguration preserves the installed working pair", () => {
  configurePlatformJwtMigration({
    enabled: true, mode: "rs256-only", issuer, verifier,
  });
  const installed = getPlatformJwtMigrationState();
  assertWorkingPair(installed);

  const other = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const wrongPublicKey = other.publicKey.export({
    format: "pem", type: "spki",
  });
  const invalidConfigurations = [
    { enabled: true, mode: "unsafe", issuer, verifier },
    {
      enabled: true, mode: "rs256-only",
      issuer: { ...issuer, privateKey: undefined }, verifier,
    },
    {
      enabled: true, mode: "rs256-only", issuer,
      verifier: { ...verifier, publicKeys: {} },
    },
    {
      enabled: true, mode: "rs256-only", issuer,
      verifier: {
        ...verifier,
        publicKeys: { "be03-startup-key": wrongPublicKey },
      },
    },
    { enabled: true, mode: "transition", issuer, verifier },
    { enabled: false, mode: "rs256-only" },
  ];

  for (const config of invalidConfigurations) {
    assert.throws(
      () => configurePlatformJwtMigration(config),
      /PLATFORM_MIGRATION_STARTUP_DENIED/
    );
    assert.strictEqual(getPlatformJwtMigrationState(), installed);
    assertWorkingPair(getPlatformJwtMigrationState());
  }
});

test("repeated transition retirement and rollback keep both sides aligned", () => {
  const legacyToken = jwt.sign({
    sub: "be03-owner",
    userId: "be03-owner",
    scope: "PLATFORM",
    tokenType: "PLATFORM_ACCESS",
  }, legacySecret, { algorithm: "HS256", expiresIn: 300 });

  for (let cycle = 0; cycle < 3; cycle++) {
    configurePlatformJwtMigration({
      enabled: true,
      mode: "transition",
      issuer,
      verifier: { ...verifier, legacySecret },
    });
    const transition = getPlatformJwtMigrationState();
    assertWorkingPair(transition);
    assert.equal(
      transition.verifier.verify(legacyToken).credentialVersion,
      "LEGACY_HS256"
    );

    configurePlatformJwtMigration({
      enabled: true, mode: "rs256-only", issuer, verifier,
    });
    const retired = getPlatformJwtMigrationState();
    assert.notStrictEqual(retired, transition);
    assertWorkingPair(retired);
    assert.throws(() => retired.verifier.verify(legacyToken));

    assert.deepEqual(configurePlatformJwtMigration(), { mode: "legacy" });
    const reset = getPlatformJwtMigrationState();
    assert.equal(reset.issuer, null);
    assert.equal(reset.verifier, null);
  }
});
