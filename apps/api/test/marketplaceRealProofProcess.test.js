"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");

const { fork } = require("node:child_process");

const {
  createHash,
  generateKeyPairSync,
} = require("node:crypto");

const jwt = require("jsonwebtoken");

const {
  createMarketplaceServiceAuthentication,
} = require("../src/isolated/marketplaceServiceAuthentication");

const {
  createMarketplaceAtomicNonceStore,
} = require("../src/isolated/marketplaceAtomicNonceStore");

const isolated = path.resolve(
  __dirname,
  "../src/isolated"
);

function send(socketPath, request, payload) {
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

      res.on("end", () => {
        resolve({
          status: res.statusCode,
          body: JSON.parse(
            Buffer.concat(chunks).toString("utf8")
          ),
        });
      });
    });

    req.on("error", reject);
    req.end(JSON.stringify({ request, payload }));
  });
}

test(
  "real RS256 authority operates across processes with durable replay rejection",
  { timeout: 20000 },
  async () => {
    const directory = fs.mkdtempSync(
      path.join(os.tmpdir(), "storvex-be02-")
    );

    const nonceDirectory = path.join(directory, "nonces");
    fs.mkdirSync(nonceDirectory, { mode: 0o700 });

    const socketPath = path.join(directory, "proof.sock");
    const workerFile = path.join(directory, "worker.cjs");

    const keys = generateKeyPairSync("rsa", {
      modulusLength: 2048,
    });

    const publicKey = keys.publicKey.export({
      type: "spki",
      format: "pem",
    });

    const communicationKey = Buffer.alloc(32, 21);
    const proofKey = Buffer.alloc(32, 37);

    const worker = `
"use strict";

const {
  createCommissionProofAuthorityRuntime,
} = require(${JSON.stringify(
  path.join(isolated, "commissionProofAuthorityRuntime.js")
)});

const {
  createCommissionProofAuthorityServer,
} = require(${JSON.stringify(
  path.join(isolated, "commissionProofAuthorityServer.js")
)});

const {
  createMarketplaceServiceAuthentication,
} = require(${JSON.stringify(
  path.join(isolated, "marketplaceServiceAuthentication.js")
)});

const {
  createMarketplaceAtomicNonceStore,
} = require(${JSON.stringify(
  path.join(isolated, "marketplaceAtomicNonceStore.js")
)});

const store = createMarketplaceAtomicNonceStore({
  directory: process.env.TEST_NONCE_DIR,
});

const authenticator = createMarketplaceServiceAuthentication({
  signingKey: Buffer.from(
    process.env.TEST_COMMUNICATION_KEY,
    "base64"
  ),
  sender: "platform-issuer",
  receiver: "commission-proof-authority",
  consumeNonce: input => store.consumeNonce(input),
});

const runtime = createCommissionProofAuthorityRuntime({
  environment: {
    PLATFORM_JWT_PUBLIC_KEYS:
      process.env.TEST_PUBLIC_KEYS,
    MARKETPLACE_APPROVAL_PROOF_KEY:
      process.env.TEST_PROOF_KEY,
  },
  reader: {
    platformUser: {
      async findUnique({ where }) {
        return {
          id: where.id,
          role: "PLATFORM_OWNER",
          isActive: true,
        };
      },
    },
    marketplaceCommissionPolicy: {
      async findUnique({ where }) {
        return {
          id: where.id,
          tenantId: "tenant-1",
          status: "DRAFT",
        };
      },
    },
  },
});

const server = createCommissionProofAuthorityServer({
  runtime,
  authenticator,
  socketPath: process.env.TEST_SOCKET,
});

server.listen()
  .then(() => process.send({ ready: true }))
  .catch(() => process.exit(1));

process.on("message", async message => {
  if (message?.stop) {
    await server.close();
    process.exit(0);
  }
});
`;

    fs.writeFileSync(workerFile, worker, {
      mode: 0o600,
    });

    let child;

    const start = async () => {
      child = fork(workerFile, [], {
        env: {
          PATH: process.env.PATH || "",
          TEST_NONCE_DIR: nonceDirectory,
          TEST_SOCKET: socketPath,
          TEST_COMMUNICATION_KEY:
            communicationKey.toString("base64"),
          TEST_PUBLIC_KEYS: JSON.stringify({
            "key-1": publicKey,
          }),
          TEST_PROOF_KEY: proofKey.toString("base64"),
        },
        stdio: ["ignore", "ignore", "pipe", "ipc"],
      });

      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error("WORKER_START_TIMEOUT"));
        }, 5000);

        child.once("message", message => {
          clearTimeout(timer);
          message?.ready
            ? resolve()
            : reject(new Error("WORKER_NOT_READY"));
        });

        child.once("exit", code => {
          clearTimeout(timer);
          reject(new Error(`WORKER_EXIT_${code}`));
        });
      });
    };

    const stop = async () => {
      if (!child || child.exitCode !== null) return;

      const stoppingChild = child;

      await new Promise(resolve => {
        const timer = setTimeout(() => {
          stoppingChild.kill("SIGKILL");
        }, 3000);

        stoppingChild.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });

        if (stoppingChild.connected) {
          stoppingChild.send({ stop: true });
        } else {
          stoppingChild.kill();
        }
      });
    };

    try {
      const signer = createMarketplaceServiceAuthentication({
        signingKey: communicationKey,
        sender: "platform-issuer",
        receiver: "commission-proof-authority",
      });

      const token = jwt.sign({
        sub: "owner-1",
        userId: "owner-1",
        scope: "PLATFORM",
        tokenType: "PLATFORM_ACCESS",
      }, keys.privateKey, {
        algorithm: "RS256",
        keyid: "key-1",
        issuer: "storvex-platform",
        audience: "storvex-platform-web",
        expiresIn: "5m",
      });

      const payload = {
        platformAccessToken: token,
        expectedTenantId: "tenant-1",
        policyId: "policy-1",
        effectiveFrom: new Date(
          Date.now() + 3600000
        ).toISOString(),
      };

      const digest = createHash("sha256")
        .update(JSON.stringify(payload))
        .digest("hex");

      const signed = signer.sign({
        operation: "issue-approval-proof",
        payloadDigest: digest,
      });

      await start();

      assert.notEqual(child.pid, process.pid);

      const first = await send(
        socketPath,
        signed,
        payload
      );

      assert.equal(first.status, 200);
      assert.equal(first.body.proof.actorId, "owner-1");
      assert.equal(first.body.proof.tenantId, "tenant-1");
      assert.equal(first.body.proof.policyId, "policy-1");
      assert.match(
        first.body.proof.signature,
        /^[0-9a-f]{64}$/
      );

      const replay = await send(
        socketPath,
        signed,
        payload
      );

      assert.equal(replay.status, 403);

      await stop();
      await start();

      const afterRestart = await send(
        socketPath,
        signed,
        payload
      );

      assert.equal(afterRestart.status, 403);

      const tampered = await send(
        socketPath,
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

      const fresh = await send(
        socketPath,
        signer.sign({
          operation: "issue-approval-proof",
          payloadDigest: digest,
        }),
        payload
      );

      assert.equal(fresh.status, 200);

      const store = createMarketplaceAtomicNonceStore({
        directory: nonceDirectory,
      });

      assert.equal(
        await store.consumeNonce({
          sender: "platform-issuer",
          receiver: "commission-proof-authority",
          nonce: signed.nonce,
          expiresAt: Date.now() + 10000,
        }),
        false
      );
    } finally {
      await stop();

      fs.rmSync(directory, {
        recursive: true,
        force: true,
      });
    }
  }
);
