"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");

const {
  createMarketplaceServiceAuthentication,
} = require("../src/isolated/marketplaceServiceAuthentication");

const workerSource = `
"use strict";

const {
  createCommissionProofAuthorityServer,
} = require(${JSON.stringify(
  path.resolve(__dirname,
    "../src/isolated/commissionProofAuthorityServer.js")
)});

const {
  createMarketplaceServiceAuthentication,
} = require(${JSON.stringify(
  path.resolve(__dirname,
    "../src/isolated/marketplaceServiceAuthentication.js")
)});

const { createHash } = require("node:crypto");

const used = new Set();

const key = Buffer.from(process.env.TEST_SERVICE_KEY, "base64");

const authenticator = createMarketplaceServiceAuthentication({
  signingKey: key,
  sender: "platform-issuer",
  receiver: "commission-proof-authority",
  consumeNonce: async ({ nonce }) => {
    if (used.has(nonce)) return false;
    used.add(nonce);
    return true;
  },
});

const runtime = {
  async issueAuthenticatedApprovalProof({
    request,
    payload,
    authenticator,
  }) {
    const digest = createHash("sha256")
      .update(JSON.stringify(payload))
      .digest("hex");

    if (
      request.operation !== "issue-approval-proof" ||
      request.payloadDigest !== digest
    ) {
      throw new Error("DENIED");
    }

    await authenticator.verify(request);

    return {
      actorId: "synthetic-owner",
      tenantId: payload.expectedTenantId,
      policyId: payload.policyId,
      signature: "a".repeat(64),
    };
  },
};

const server = createCommissionProofAuthorityServer({
  runtime,
  authenticator,
  socketPath: process.env.TEST_SOCKET_PATH,
});

server.listen().then(() => {
  process.send({ ready: true });
}).catch(() => {
  process.exitCode = 1;
});

process.on("message", async message => {
  if (message?.stop) {
    await server.close();
    process.exit(0);
  }
});
`;

test("independent proof process authenticates and rejects replay", async () => {
  const dir = fs.mkdtempSync(
    path.join(os.tmpdir(), "storvex-isolation-")
  );

  const workerFile = path.join(dir, "worker.cjs");
  const socketPath = path.join(dir, "proof.sock");

  fs.writeFileSync(workerFile, workerSource, {
    mode: 0o600,
  });

  const key = Buffer.alloc(32, 21);

  const child = fork(workerFile, [], {
    env: {
      PATH: process.env.PATH || "",
      TEST_SERVICE_KEY: key.toString("base64"),
      TEST_SOCKET_PATH: socketPath,
    },
    stdio: ["ignore", "ignore", "pipe", "ipc"],
  });

  const signer = createMarketplaceServiceAuthentication({
    signingKey: key,
    sender: "platform-issuer",
    receiver: "commission-proof-authority",
  });

  function send(request, payload) {
    return new Promise((resolve, reject) => {
      const req = http.request({
        socketPath,
        method: "POST",
        path: "/internal/commission/approval-proof",
        headers: {
          "Content-Type": "application/json",
        },
      }, res => {
        const chunks = [];

        res.on("data", chunk => chunks.push(chunk));
        res.on("end", () => resolve({
          status: res.statusCode,
          body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
        }));
      });

      req.on("error", reject);
      req.end(JSON.stringify({ request, payload }));
    });
  }

  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error("PROOF_PROCESS_START_TIMEOUT"));
      }, 5000);

      child.once("message", message => {
        clearTimeout(timer);
        message?.ready
          ? resolve()
          : reject(new Error("PROOF_PROCESS_NOT_READY"));
      });

      child.once("exit", code => {
        clearTimeout(timer);
        reject(new Error(`PROOF_PROCESS_EXIT_${code}`));
      });
    });

    assert.notEqual(child.pid, process.pid);
    assert.equal(fs.statSync(socketPath).mode & 0o777, 0o600);

    const payload = {
      expectedTenantId: "tenant-1",
      policyId: "policy-1",
    };

    const digest = createHash("sha256")
      .update(JSON.stringify(payload))
      .digest("hex");

    const request = signer.sign({
      operation: "issue-approval-proof",
      payloadDigest: digest,
    });

    const first = await send(request, payload);
    assert.equal(first.status, 200);
    assert.equal(first.body.proof.tenantId, "tenant-1");

    const replay = await send(request, payload);
    assert.equal(replay.status, 403);

    const tampered = await send(
      signer.sign({
        operation: "issue-approval-proof",
        payloadDigest: digest,
      }),
      {
        ...payload,
        expectedTenantId: "tenant-2",
      }
    );

    assert.equal(tampered.status, 403);
  } finally {
    if (child.connected) child.send({ stop: true });

    await new Promise(resolve => {
      if (child.exitCode !== null) return resolve();

      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        resolve();
      }, 3000);

      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });

    fs.rmSync(dir, {
      recursive: true,
      force: true,
    });
  }
});
