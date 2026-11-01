"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");

const {
  createCommissionProofAuthorityServer,
} = require("../src/isolated/commissionProofAuthorityServer");

test("Unix-socket proof service rejects unauthenticated requests", async () => {
  const dir = fs.mkdtempSync(
    path.join(os.tmpdir(), "storvex-proof-")
  );

  const socketPath = path.join(dir, "proof.sock");

  let proofCalls = 0;

  const server = createCommissionProofAuthorityServer({
    socketPath,
    runtime: {
      async issueAuthenticatedApprovalProof() {
        proofCalls++;
        throw new Error("DENIED");
      },
    },
    authenticator: {
      async verify() {
        throw new Error("DENIED");
      },
    },
  });

  try {
    await server.listen();

    const response = await new Promise((resolve, reject) => {
      const req = http.request({
        socketPath,
        method: "POST",
        path: "/internal/commission/approval-proof",
        headers: {
          "Content-Type": "application/json",
        },
      }, res => {
        let body = "";
        res.on("data", chunk => {
          body += chunk;
        });
        res.on("end", () => {
          resolve({ status: res.statusCode, body });
        });
      });

      req.on("error", reject);
      req.end(JSON.stringify({
        request: {},
        payload: {},
      }));
    });

    assert.equal(response.status, 403);
    assert.equal(proofCalls, 1);
    assert.equal(fs.statSync(socketPath).mode & 0o777, 0o600);
  } finally {
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("authenticated Unix-socket requests succeed once and reject replay", async () => {
  const { createHash } = require("node:crypto");

  const {
    createMarketplaceServiceAuthentication,
  } = require("../src/isolated/marketplaceServiceAuthentication");

  const dir = fs.mkdtempSync(
    path.join(os.tmpdir(), "storvex-proof-auth-")
  );

  const socketPath = path.join(dir, "proof.sock");
  const consumed = new Set();

  const authConfig = {
    signingKey: Buffer.alloc(32, 19),
    sender: "platform-issuer",
    receiver: "commission-proof-authority",
  };

  const signer = createMarketplaceServiceAuthentication(authConfig);

  const verifier = createMarketplaceServiceAuthentication({
    ...authConfig,
    consumeNonce: async ({ nonce }) => {
      if (consumed.has(nonce)) return false;
      consumed.add(nonce);
      return true;
    },
  });

  let acceptedCalls = 0;

  const server = createCommissionProofAuthorityServer({
    socketPath,
    authenticator: verifier,
    runtime: {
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

        const verified = await authenticator.verify(request);

        if (!verified.authenticated) {
          throw new Error("DENIED");
        }

        acceptedCalls++;

        return {
          actorId: "synthetic-owner",
          tenantId: payload.expectedTenantId,
          policyId: payload.policyId,
          signature: "a".repeat(64),
        };
      },
    },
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
    await server.listen();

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
    assert.equal(acceptedCalls, 1);

    const replay = await send(request, payload);

    assert.equal(replay.status, 403);
    assert.equal(acceptedCalls, 1);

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
    assert.equal(acceptedCalls, 1);
  } finally {
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
