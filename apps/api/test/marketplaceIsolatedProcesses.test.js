"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");

const directory = path.resolve(__dirname, "../src/isolated");

const cases = [
  {
    file: "platformIssuer.js",
    required: {
      PLATFORM_JWT_PRIVATE_KEY: "test-private-key",
      PLATFORM_JWT_KEY_ID: "test-key-id",
    },
    forbidden: "MARKETPLACE_APPROVAL_PROOF_KEY",
  },
  {
    file: "commissionProofAuthority.js",
    required: {
      PLATFORM_JWT_PUBLIC_KEYS: "test-public-keys",
      MARKETPLACE_APPROVAL_PROOF_KEY: "test-proof-key",
    },
    forbidden: "PLATFORM_JWT_PRIVATE_KEY",
  },
  {
    file: "commissionFinancialExecutor.js",
    required: {
      MARKETPLACE_FINANCIAL_DATABASE_URL: "test-db-url",
    },
    forbidden: "PLATFORM_JWT_SECRET",
  },
];

function run(file, environment) {
  return spawnSync(
    process.execPath,
    [path.join(directory, file)],
    {
      env: {
        PATH: process.env.PATH || "",
        ...environment,
      },
      encoding: "utf8",
      timeout: 5000,
    }
  );
}

for (const item of cases) {
  test(`${item.file} accepts its own credentials`, () => {
    const result = run(item.file, item.required);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /service disabled/);
  });

  test(`${item.file} rejects missing credentials`, () => {
    const result = run(item.file, {});
    assert.notEqual(result.status, 0);
  });

  test(`${item.file} rejects forbidden credentials`, () => {
    const result = run(item.file, {
      ...item.required,
      [item.forbidden]: "forbidden-secret",
    });
    assert.notEqual(result.status, 0);
  });
}
