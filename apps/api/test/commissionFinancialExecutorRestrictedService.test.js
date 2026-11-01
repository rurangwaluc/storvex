"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");

const {
  createRestrictedCommissionFinancialExecutorService,
} = require("../src/isolated/commissionFinancialExecutorService");

function fixture() {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), "storvex-restricted-")
  );

  fs.chmodSync(root, 0o700);

  const nonceDirectory = path.join(root, "nonces");
  fs.mkdirSync(nonceDirectory, { mode: 0o700 });

  const socketPath = path.join(root, "executor.sock");

  const applicationUrl =
    "postgresql://ordinary:sample@db.example.invalid:5432/storvex" +
    "?sslmode=verify-full";

  const financialUrl =
    "postgresql://storvex_marketplace_approval_executor:" +
    "sample@db.example.invalid:5432/storvex" +
    "?sslmode=verify-full";

  return {
    root,
    nonceDirectory,
    socketPath,
    applicationUrl,
    financialUrl,
    cleanup() {
      fs.rmSync(root, {
        recursive: true,
        force: true,
      });
    },
  };
}

test("restricted service requires all dependencies", t => {
  const f = fixture();
  t.after(() => f.cleanup());

  assert.throws(
    () => createRestrictedCommissionFinancialExecutorService({
      environment: {},
      applicationUrl: f.applicationUrl,
      signingKey: Buffer.alloc(32),
      nonceDirectory: f.nonceDirectory,
      socketPath: f.socketPath,
    }),
    /MARKETPLACE_RESTRICTED_EXECUTOR_CONFIG_DENIED/
  );
});

test("ordinary database credentials cannot start executor", t => {
  const f = fixture();
  t.after(() => f.cleanup());

  let constructed = 0;

  class PrismaClientClass {
    constructor() {
      constructed += 1;
    }
  }

  assert.throws(
    () => createRestrictedCommissionFinancialExecutorService({
      environment: {
        MARKETPLACE_FINANCIAL_DATABASE_URL: f.applicationUrl,
      },
      applicationUrl: f.applicationUrl,
      PrismaClientClass,
      signingKey: Buffer.alloc(32, 0x41),
      nonceDirectory: f.nonceDirectory,
      socketPath: f.socketPath,
    }),
    /Marketplace financial connection configuration rejected/
  );

  assert.equal(constructed, 0);
});

test("restricted service rejects unrelated signing secrets", t => {
  const f = fixture();
  t.after(() => f.cleanup());

  let disconnected = 0;
  let constructed = 0;

  class PrismaClientClass {
    constructor() { constructed += 1; }
    async $transaction() {}

    async $disconnect() {
      disconnected += 1;
    }
  }

  assert.throws(
    () => createRestrictedCommissionFinancialExecutorService({
      environment: {
        MARKETPLACE_FINANCIAL_DATABASE_URL: f.financialUrl,
        PLATFORM_JWT_PRIVATE_KEY: "forbidden",
      },
      applicationUrl: f.applicationUrl,
      PrismaClientClass,
      signingKey: Buffer.alloc(32, 0x41),
      nonceDirectory: f.nonceDirectory,
      socketPath: f.socketPath,
    }),
    /STORVEX_RUNTIME_CREDENTIAL_ISOLATION_FAILED/
  );

  assert.equal(constructed, 0);
  assert.equal(disconnected, 0);
});

test("private service starts without mounting public API", async t => {
  const f = fixture();
  t.after(() => f.cleanup());

  let disconnected = 0;

  class PrismaClientClass {
    async $transaction() {
      throw new Error("UNEXPECTED_DATABASE_TRANSACTION");
    }

    async $disconnect() {
      disconnected += 1;
    }
  }

  const service = createRestrictedCommissionFinancialExecutorService({
    environment: {
      MARKETPLACE_FINANCIAL_DATABASE_URL: f.financialUrl,
    },
    applicationUrl: f.applicationUrl,
    PrismaClientClass,
    signingKey: Buffer.alloc(32, 0x41),
    nonceDirectory: f.nonceDirectory,
    socketPath: f.socketPath,
  });

  try {
    assert.equal(service.financialOperationsEnabled, false);

    await service.listen();

    assert.equal(
      fs.statSync(f.socketPath).mode & 0o777,
      0o600
    );

    const response = await new Promise((resolve, reject) => {
      const req = http.request({
        socketPath: f.socketPath,
        agent: false,
        path: "/commission/approve",
        method: "POST",
      }, res => {
        res.resume();
        res.on("end", () => resolve(res.statusCode));
      });

      req.on("error", reject);
      req.end();
    });

    assert.equal(response, 404);
  } finally {
    await service.close();
  }

  assert.equal(disconnected, 1);

  await assert.rejects(
    service.listen(),
    /MARKETPLACE_RESTRICTED_EXECUTOR_CLOSED/
  );
});
