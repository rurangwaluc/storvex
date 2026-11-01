"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  launchExecutor,
} = require("../src/isolated/commissionExecutorProcessSupervisor");

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function fixture(t) {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), "sv-be02-super-")
  );

  fs.chmodSync(root, 0o700);

  const socketDir = path.join(root, "socket");
  const nonceDir = path.join(root, "nonces");

  fs.mkdirSync(socketDir, { mode: 0o700 });
  fs.mkdirSync(nonceDir, { mode: 0o700 });

  const socketPath = path.join(socketDir, "executor.sock");
  const applicationUrl =
    "postgresql://ordinary:unused@db.example.invalid:5432/storvex?sslmode=verify-full";

  const executorUrl =
    "postgresql://storvex_marketplace_approval_executor:unused@db.example.invalid:5432/storvex?sslmode=verify-full";

  t.after(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  return {
    socketPath,
    config: {
      MARKETPLACE_FINANCIAL_DATABASE_URL: executorUrl,
      STORVEX_APPLICATION_DB_IDENTITY: applicationUrl,
      STORVEX_EXECUTOR_SOCKET: socketPath,
      STORVEX_EXECUTOR_NONCE_DIR: nonceDir,
      STORVEX_EXECUTOR_SERVICE_KEY:
        Buffer.alloc(32, 81).toString("base64"),
    },
  };
}

async function ready(instance, socketPath) {
  for (let i = 0; i < 100; i++) {
    if (fs.existsSync(socketPath)) return;

    const outcome = await Promise.race([
      instance.completed.then(result => ({
        finished: true,
        result,
      })),
      delay(50).then(() => ({ finished: false })),
    ]);

    if (outcome.finished) {
      throw new Error(
        "REAL_WORKER_EXITED_BEFORE_READY:" +
        outcome.result.status
      );
    }
  }

  throw new Error("REAL_WORKER_READINESS_TIMEOUT");
}

async function stop(instance) {
  const result = await Promise.race([
    instance.stop(),
    delay(5000).then(() => {
      throw new Error("SUPERVISED_SHUTDOWN_TIMEOUT");
    }),
  ]);

  assert.equal(
    result.status,
    "exited",
    "Financial worker termination was not confirmed"
  );

  return result;
}

test(
  "real financial worker starts and stops under supervisor",
  { timeout: 15000 },
  async t => {
    const f = fixture(t);
    const worker = launchExecutor(f.config);

    try {
      assert.ok(worker.pid > 0);
      await ready(worker, f.socketPath);

      const result = await stop(worker);

      assert.equal(result.code, 0);
      assert.equal(
        fs.existsSync(f.socketPath),
        false,
        "Private socket remained after shutdown"
      );
    } finally {
      await stop(worker);
    }
  }
);

test(
  "real financial worker restarts on the same restricted directories",
  { timeout: 20000 },
  async t => {
    const f = fixture(t);

    for (let attempt = 0; attempt < 2; attempt++) {
      const worker = launchExecutor(f.config);

      try {
        await ready(worker, f.socketPath);

        const result = await stop(worker);
        assert.equal(result.code, 0);
        assert.equal(fs.existsSync(f.socketPath), false);
      } finally {
        await stop(worker);
      }
    }
  }
);
