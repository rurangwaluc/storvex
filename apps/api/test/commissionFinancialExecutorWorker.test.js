"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { prepareExecutorConfiguration, start } =
  require("../src/isolated/commissionFinancialExecutorWorker");

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "storvex-be02-worker-"));
  fs.chmodSync(root, 0o700);
  const nonceDirectory = path.join(root, "nonce");
  fs.mkdirSync(nonceDirectory, { mode: 0o700 });
  return {
    root,
    env: {
      STORVEX_EXECUTOR_ENABLED: "local-test-only",
      STORVEX_EXECUTOR_SOCKET: path.join(root, "exec.sock"),
      STORVEX_EXECUTOR_NONCE_DIR: nonceDirectory,
      STORVEX_EXECUTOR_SERVICE_KEY: Buffer.alloc(32, 0x54).toString("base64"),
      STORVEX_APPLICATION_DB_IDENTITY:
        "postgresql://ordinary:placeholder@db.example.invalid:5432/storvex?sslmode=verify-full",
      MARKETPLACE_FINANCIAL_DATABASE_URL:
        "postgresql://storvex_marketplace_approval_executor:placeholder@db.example.invalid:5432/storvex?sslmode=verify-full",
    },
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}
test("valid isolated configuration contains only financial DB identity", t => {
  const f = fixture(); t.after(f.cleanup);
  const result = prepareExecutorConfiguration(f.env);
  assert.deepEqual(Object.keys(result.environment), ["MARKETPLACE_FINANCIAL_DATABASE_URL"]);
  assert.equal(result.signingKey.length, 32);
});
test("production mode and missing explicit local-test authorization denied", t => {
  const f = fixture(); t.after(f.cleanup);
  for (const enabled of [undefined, "production", "true"]) {
    assert.throws(() => prepareExecutorConfiguration({
      ...f.env, STORVEX_EXECUTOR_ENABLED: enabled,
    }), /MARKETPLACE_EXECUTOR_BOOT_DENIED/);
  }
});
test("foreign secrets rejected before client creation", async t => {
  const f = fixture(); t.after(f.cleanup);
  let constructed = 0;
  class Client { constructor() { constructed++; } }
  for (const field of ["PLATFORM_JWT_PRIVATE_KEY", "MARKETPLACE_APPROVAL_PROOF_KEY", "DATABASE_URL", "FLUTTERWAVE_SECRET_KEY"]) {
    await assert.rejects(start({ environment: { ...f.env, [field]: "forbidden" }, PrismaClientClass: Client }), /MARKETPLACE_EXECUTOR_BOOT_DENIED/);
  }
  assert.equal(constructed, 0);
});
test("weak keys, duplicate rotation keys and insecure directories rejected", t => {
  const f = fixture(); t.after(f.cleanup);
  assert.throws(() => prepareExecutorConfiguration({ ...f.env, STORVEX_EXECUTOR_SERVICE_KEY: "short" }), /MARKETPLACE_EXECUTOR_BOOT_DENIED/);
  assert.throws(() => prepareExecutorConfiguration({ ...f.env, STORVEX_EXECUTOR_PREVIOUS_SERVICE_KEY: f.env.STORVEX_EXECUTOR_SERVICE_KEY }), /MARKETPLACE_EXECUTOR_BOOT_DENIED/);
  fs.chmodSync(f.root, 0o755);
  assert.throws(() => prepareExecutorConfiguration(f.env), /MARKETPLACE_EXECUTOR_BOOT_DENIED/);
});
test("independent process cannot start without isolated credentials", () => {
  const executable = path.join(__dirname, "../src/isolated/commissionFinancialExecutorWorker.js");
  const child = spawnSync(process.execPath, [executable], {env: {PATH: process.env.PATH}, encoding: "utf8", timeout: 5000});
  assert.notEqual(child.status, 0);
  assert.match(child.stderr, /MARKETPLACE_EXECUTOR_START_FAILED/);
  assert.doesNotMatch(child.stderr, /postgresql:\/\//);
});
