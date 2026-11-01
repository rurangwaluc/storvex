"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { createHash } = require("node:crypto");

const {
  createCommissionFinancialExecutorServer,
} = require("../src/isolated/commissionFinancialExecutorServer");

const {
  createMarketplaceServiceAuthentication,
} = require("../src/isolated/marketplaceServiceAuthentication");

async function fixture() {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "storvex-be02-exec-")
  );
  fs.chmodSync(directory, 0o700);

  const socketPath = path.join(directory, "executor.sock");
  const used = new Set();
  const key = Buffer.alloc(32, 0x75);
  let executions = 0;

  const sender = createMarketplaceServiceAuthentication({
    signingKey: key,
    sender: "proof-authority",
    receiver: "financial-executor",
  });

  const receiver = createMarketplaceServiceAuthentication({
    signingKey: key,
    sender: "proof-authority",
    receiver: "financial-executor",
    consumeNonce: async ({ nonce }) => {
      if (used.has(nonce)) return false;
      used.add(nonce);
      return true;
    },
  });

  const runtime = {
    async executeProtectedApproval(input) {
      executions += 1;
      assert.ok(input.effectiveFrom instanceof Date);

      return {
        approvalRecorded: true,
        financialOperationsEnabled: false,
        ledgerPostingAuthorized: false,
      };
    },
  };

  const server = createCommissionFinancialExecutorServer({
    runtime,
    authenticator: receiver,
    socketPath,
  });

  await server.listen();

  async function request(body, requestPath =
    "/internal/commission/execute-approval") {
    return new Promise((resolve, reject) => {
      const req = http.request({
        socketPath,
        path: requestPath,
        method: "POST",
        headers: { "Content-Type": "application/json" },
      }, res => {
        const chunks = [];
        res.on("data", chunk => chunks.push(chunk));
        res.on("end", () => resolve({
          status: res.statusCode,
          body: Buffer.concat(chunks).toString("utf8"),
        }));
      });

      req.on("error", reject);
      req.end(JSON.stringify(body));
    });
  }

  function signed(payload) {
    const payloadDigest = createHash("sha256")
      .update(JSON.stringify(payload))
      .digest("hex");

    return {
      request: sender.sign({
        operation: "execute-approval",
        payloadDigest,
      }),
      payload,
    };
  }

  return {
    request,
    signed,
    get executions() {
      return executions;
    },
    socketPath,
    async close() {
      await server.close();
      fs.rmSync(directory, {
        recursive: true,
        force: true,
      });
    },
  };
}

function payload() {
  return {
    actor: {
      platformUserId: "owner-1",
      role: "PLATFORM_OWNER",
    },
    expectedTenantId: "tenant-1",
    policyId: "policy-1",
    effectiveFrom: new Date(
      Date.now() + 86400000
    ).toISOString(),
    proof: { version: 2 },
  };
}

test("authenticated request reaches protected executor", async t => {
  const f = await fixture();
  t.after(() => f.close());

  assert.equal(
    fs.statSync(f.socketPath).mode & 0o777,
    0o600
  );

  const response = await f.request(f.signed(payload()));

  assert.equal(response.status, 200);
  assert.equal(f.executions, 1);
  assert.equal(
    JSON.parse(response.body).financialOperationsEnabled,
    false
  );
});

test("replayed request cannot execute twice", async t => {
  const f = await fixture();
  t.after(() => f.close());

  const body = f.signed(payload());

  assert.equal((await f.request(body)).status, 200);
  assert.equal((await f.request(body)).status, 403);
  assert.equal(f.executions, 1);
});

test("tampered payload cannot reach executor", async t => {
  const f = await fixture();
  t.after(() => f.close());

  const body = f.signed(payload());
  body.payload.expectedTenantId = "other-tenant";

  assert.equal((await f.request(body)).status, 403);
  assert.equal(f.executions, 0);
});

test("unsigned request is rejected", async t => {
  const f = await fixture();
  t.after(() => f.close());

  const response = await f.request({
    request: {},
    payload: payload(),
  });

  assert.equal(response.status, 403);
  assert.equal(f.executions, 0);
});

test("wrong service route cannot execute approval", async t => {
  const f = await fixture();
  t.after(() => f.close());

  const response = await f.request(
    f.signed(payload()),
    "/commission/approve"
  );

  assert.equal(response.status, 404);
  assert.equal(f.executions, 0);
});

test("invalid approval date is rejected", async t => {
  const f = await fixture();
  t.after(() => f.close());

  const input = payload();
  input.effectiveFrom = "invalid-date";

  assert.equal(
    (await f.request(f.signed(input))).status,
    403
  );
  assert.equal(f.executions, 0);
});
