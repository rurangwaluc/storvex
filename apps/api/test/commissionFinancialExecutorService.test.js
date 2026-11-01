"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { createHash } = require("node:crypto");

const {
  createCommissionFinancialExecutorService,
} = require("../src/isolated/commissionFinancialExecutorService");

const {
  createMarketplaceServiceAuthentication,
} = require("../src/isolated/marketplaceServiceAuthentication");

function setup() {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), "storvex-be02-durable-")
  );

  fs.chmodSync(root, 0o700);

  const nonceDirectory = path.join(root, "nonces");
  fs.mkdirSync(nonceDirectory, { mode: 0o700 });

  return {
    root,
    nonceDirectory,
    socketPath: path.join(root, "executor.sock"),
    cleanup() {
      fs.rmSync(root, {
        recursive: true,
        force: true,
      });
    },
  };
}

function request(socketPath, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      socketPath,
      agent: false,
      path: "/internal/commission/execute-approval",
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
    }, response => {
      const chunks = [];

      response.on("data", chunk =>
        chunks.push(chunk)
      );

      response.on("end", () => resolve({
        status: response.statusCode,
        body: Buffer.concat(chunks).toString("utf8"),
      }));
    });

    req.on("error", reject);
    req.end(JSON.stringify(body));
  });
}

function createSignedRequest(key) {
  const signer = createMarketplaceServiceAuthentication({
    signingKey: key,
    sender: "proof-authority",
    receiver: "financial-executor",
  });

  const payload = {
    actor: {
      platformUserId: "owner-test",
      role: "PLATFORM_OWNER",
    },
    expectedTenantId: "tenant-test",
    policyId: "policy-test",
    effectiveFrom: new Date(
      Date.now() + 86400000
    ).toISOString(),
    proof: {
      version: 2,
    },
  };

  const payloadDigest = createHash("sha256")
    .update(JSON.stringify(payload))
    .digest("hex");

  return {
    payload,
    request: signer.sign({
      operation: "execute-approval",
      payloadDigest,
    }),
  };
}

test(
  "authenticated execution rejects replay after service restart",
  async t => {
    const fixture = setup();
    t.after(() => fixture.cleanup());

    const signingKey = Buffer.alloc(32, 0x76);

    let executions = 0;

    const runtime = {
      async executeProtectedApproval() {
        executions += 1;

        return {
          approvalRecorded: true,
          ledgerPostingAuthorized: false,
          financialOperationsEnabled: false,
        };
      },
    };

    const signed = createSignedRequest(signingKey);

    const first = createCommissionFinancialExecutorService({
      runtime,
      signingKey,
      nonceDirectory: fixture.nonceDirectory,
      socketPath: fixture.socketPath,
    });

    await first.listen();

    try {
      const response = await request(
        fixture.socketPath,
        signed
      );

      assert.equal(response.status, 200);
      assert.equal(executions, 1);
    } finally {
      await first.close();
    }

    // Simulates a fresh service instance using the
    // same durable nonce directory.
    const restarted =
      createCommissionFinancialExecutorService({
        runtime,
        signingKey,
        nonceDirectory: fixture.nonceDirectory,
        socketPath: fixture.socketPath,
      });

    await restarted.listen();

    try {
      const replay = await request(
        fixture.socketPath,
        signed
      );

      assert.equal(replay.status, 403);
      assert.equal(executions, 1);
    } finally {
      await restarted.close();
    }
  }
);

test(
  "wrong service signing key cannot execute approval",
  async t => {
    const fixture = setup();
    t.after(() => fixture.cleanup());

    let executions = 0;

    const runtime = {
      async executeProtectedApproval() {
        executions += 1;

        return {
          approvalRecorded: true,
          ledgerPostingAuthorized: false,
          financialOperationsEnabled: false,
        };
      },
    };

    const server = createCommissionFinancialExecutorService({
      runtime,
      signingKey: Buffer.alloc(32, 0x77),
      nonceDirectory: fixture.nonceDirectory,
      socketPath: fixture.socketPath,
    });

    await server.listen();

    try {
      const forged = createSignedRequest(
        Buffer.alloc(32, 0x78)
      );

      const response = await request(
        fixture.socketPath,
        forged
      );

      assert.equal(response.status, 403);
      assert.equal(executions, 0);
    } finally {
      await server.close();
    }
  }
);

test(
  "insecure nonce directory is rejected",
  t => {
    const fixture = setup();
    t.after(() => fixture.cleanup());

    fs.chmodSync(fixture.nonceDirectory, 0o755);

    assert.throws(
      () => createCommissionFinancialExecutorService({
        runtime: {
          executeProtectedApproval: async () => {},
        },
        signingKey: Buffer.alloc(32, 0x77),
        nonceDirectory: fixture.nonceDirectory,
        socketPath: fixture.socketPath,
      }),
      /MARKETPLACE_NONCE_STORE_DENIED/
    );
  }
);

test(
  "financial executor requires a valid service key",
  t => {
    const fixture = setup();
    t.after(() => fixture.cleanup());

    for (const key of [
      undefined,
      "secret",
      Buffer.alloc(16),
    ]) {
      assert.throws(
        () => createCommissionFinancialExecutorService({
          runtime: {
            executeProtectedApproval: async () => {},
          },
          signingKey: key,
          nonceDirectory: fixture.nonceDirectory,
          socketPath: fixture.socketPath,
        }),
        /MARKETPLACE_FINANCIAL_SERVICE_CONFIG_DENIED/
      );
    }
  }
);
