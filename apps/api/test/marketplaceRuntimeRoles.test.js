"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  ROLES,
  validateRuntimeCredentials,
} = require("../src/isolated/marketplaceRuntimeRoles");

const credentials = {
  PLATFORM_JWT_PRIVATE_KEY: "synthetic-private-key",
  PLATFORM_JWT_KEY_ID: "test-key",
  PLATFORM_JWT_PUBLIC_KEYS: "synthetic-public-keys",
  MARKETPLACE_APPROVAL_PROOF_KEY: "synthetic-proof-key",
  MARKETPLACE_FINANCIAL_DATABASE_URL: "synthetic-db-url",
};

const allowed = {
  [ROLES.PLATFORM_ISSUER]: [
    "PLATFORM_JWT_PRIVATE_KEY",
    "PLATFORM_JWT_KEY_ID",
  ],
  [ROLES.PROOF_AUTHORITY]: [
    "PLATFORM_JWT_PUBLIC_KEYS",
    "MARKETPLACE_APPROVAL_PROOF_KEY",
  ],
  [ROLES.FINANCIAL_EXECUTOR]: [
    "MARKETPLACE_FINANCIAL_DATABASE_URL",
  ],
};

const forbiddenLegacy = [
  "PLATFORM_JWT_SECRET",
  "JWT_SECRET",
  "ACCESS_TOKEN_SECRET",
  "AUTH_SECRET",
  "BETTER_AUTH_SECRET",
  "DATABASE_URL",
  "DIRECT_URL",
  "SHADOW_DATABASE_URL",
];

for (const [role, names] of Object.entries(allowed)) {
  const environment = Object.fromEntries(
    names.map(name => [name, credentials[name]])
  );

  test(`${role} accepts only required credentials`, () => {
    const result = validateRuntimeCredentials(
      role,
      environment
    );

    assert.equal(result.credentialsValidated, true);
    assert.equal(result.financialOperationsEnabled, false);
  });

  test(`${role} rejects missing credentials`, () => {
    for (const missing of names) {
      const invalid = { ...environment };
      delete invalid[missing];

      assert.throws(() =>
        validateRuntimeCredentials(role, invalid)
      );
    }
  });

  test(`${role} rejects credentials belonging to other roles`, () => {
    for (const [name, value] of Object.entries(credentials)) {
      if (names.includes(name)) continue;

      assert.throws(() =>
        validateRuntimeCredentials(role, {
          ...environment,
          [name]: value,
        })
      );
    }
  });

  test(`${role} rejects legacy and ordinary database secrets`, () => {
    for (const name of forbiddenLegacy) {
      assert.throws(() =>
        validateRuntimeCredentials(role, {
          ...environment,
          [name]: "synthetic-secret",
        })
      );
    }
  });
}

test("unknown runtime role is rejected", () => {
  assert.throws(() =>
    validateRuntimeCredentials("unknown-role", {})
  );
});

test("isolated marketplace services reject unrelated service secrets", () => {
  const base = {
    PLATFORM_JWT_PUBLIC_KEYS: "synthetic-public-keys",
    MARKETPLACE_APPROVAL_PROOF_KEY: "synthetic-proof-key",
  };

  for (const secret of [
    "REDIS_URL",
    "FLUTTERWAVE_SECRET_KEY",
    "FLUTTERWAVE_ENCRYPTION_KEY",
    "RESEND_API_KEY",
  ]) {
    assert.throws(() => validateRuntimeCredentials(
      ROLES.PROOF_AUTHORITY,
      {
        ...base,
        [secret]: "synthetic-value",
      }
    ));
  }
});
