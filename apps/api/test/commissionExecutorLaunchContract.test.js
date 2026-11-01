"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  createExecutorLaunchEnvironment,
} = require("../src/isolated/commissionExecutorLaunchContract");

function fixture(t) {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), "storvex-be02-launch-")
  );

  fs.chmodSync(root, 0o700);

  t.after(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  const nonceDirectory = path.join(root, "nonces");
  const socketDirectory = path.join(root, "socket");

  fs.mkdirSync(nonceDirectory, { mode: 0o700 });
  fs.mkdirSync(socketDirectory, { mode: 0o700 });

  return {
    MARKETPLACE_FINANCIAL_DATABASE_URL:
      "postgresql://restricted:example@localhost:5432/finance?sslmode=verify-full",
    STORVEX_APPLICATION_DB_IDENTITY:
      "postgresql://ordinary:example@localhost:5432/application",
    STORVEX_EXECUTOR_SOCKET:
      path.join(socketDirectory, "executor.sock"),
    STORVEX_EXECUTOR_NONCE_DIR: nonceDirectory,
    STORVEX_EXECUTOR_SERVICE_KEY:
      Buffer.alloc(32, 17).toString("base64"),
  };
}

test("explicit launch configuration passes local validation", t => {
  const env = createExecutorLaunchEnvironment(fixture(t));

  assert.equal(
    env.STORVEX_EXECUTOR_ENABLED,
    "local-test-only"
  );

  assert.equal(
    Object.isFrozen(env),
    true
  );

  assert.equal(
    Object.getPrototypeOf(env),
    null
  );
});

test("platform credentials cannot enter launch configuration", t => {
  const input = {
    ...fixture(t),
    PLATFORM_JWT_SECRET: "forbidden",
  };

  assert.throws(
    () => createExecutorLaunchEnvironment(input),
    /MARKETPLACE_LAUNCH_CONFIG_DENIED/
  );
});

test("ordinary database credentials cannot enter launcher", t => {
  const input = {
    ...fixture(t),
    DATABASE_URL: "postgresql://ordinary",
  };

  assert.throws(
    () => createExecutorLaunchEnvironment(input),
    /MARKETPLACE_LAUNCH_CONFIG_DENIED/
  );
});

test("Flutterwave credentials cannot enter launcher", t => {
  const input = {
    ...fixture(t),
    FLUTTERWAVE_SECRET_KEY: "forbidden",
  };

  assert.throws(
    () => createExecutorLaunchEnvironment(input),
    /MARKETPLACE_LAUNCH_CONFIG_DENIED/
  );
});

test("production enablement cannot be supplied", t => {
  const input = {
    ...fixture(t),
    STORVEX_EXECUTOR_ENABLED: "production",
  };

  assert.throws(
    () => createExecutorLaunchEnvironment(input),
    /MARKETPLACE_LAUNCH_CONFIG_DENIED/
  );
});

test("missing credentials fail closed", t => {
  const input = fixture(t);
  delete input.STORVEX_EXECUTOR_SERVICE_KEY;

  assert.throws(
    () => createExecutorLaunchEnvironment(input)
  );
});

test("duplicate rotated signing keys fail closed", t => {
  const input = fixture(t);

  input.STORVEX_EXECUTOR_PREVIOUS_SERVICE_KEY =
    input.STORVEX_EXECUTOR_SERVICE_KEY;

  assert.throws(
    () => createExecutorLaunchEnvironment(input)
  );
});

test("insecure nonce directory fails closed", t => {
  const input = fixture(t);

  fs.chmodSync(input.STORVEX_EXECUTOR_NONCE_DIR, 0o755);

  assert.throws(
    () => createExecutorLaunchEnvironment(input)
  );
});

test("unknown fields fail closed", t => {
  const input = {
    ...fixture(t),
    UNEXPECTED_CONFIGURATION: "value",
  };

  assert.throws(
    () => createExecutorLaunchEnvironment(input),
    /MARKETPLACE_LAUNCH_CONFIG_DENIED/
  );
});

test("caller environment is never implicitly copied", t => {
  const input = fixture(t);
  const env = createExecutorLaunchEnvironment(input);

  assert.deepEqual(
    Object.keys(env).sort(),
    [
      ...Object.keys(input),
      "STORVEX_EXECUTOR_ENABLED",
    ].sort()
  );

  assert.equal(env.PLATFORM_JWT_SECRET, undefined);
  assert.equal(env.DATABASE_URL, undefined);
  assert.equal(env.FLUTTERWAVE_SECRET_KEY, undefined);
});
