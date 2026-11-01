"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createCommissionProofAuthorityRuntime,
} = require("../src/isolated/commissionProofAuthorityRuntime");

test("proof authority rejects issuer signing credentials", () => {
  assert.throws(() =>
    createCommissionProofAuthorityRuntime({
      environment: {
        PLATFORM_JWT_PUBLIC_KEYS: "{}",
        MARKETPLACE_APPROVAL_PROOF_KEY:
          Buffer.alloc(32, 1).toString("base64"),
        PLATFORM_JWT_PRIVATE_KEY: "forbidden",
      },
    })
  );
});

test("proof authority rejects financial executor credentials", () => {
  assert.throws(() =>
    createCommissionProofAuthorityRuntime({
      environment: {
        PLATFORM_JWT_PUBLIC_KEYS: "{}",
        MARKETPLACE_APPROVAL_PROOF_KEY:
          Buffer.alloc(32, 1).toString("base64"),
        MARKETPLACE_FINANCIAL_DATABASE_URL: "forbidden",
      },
    })
  );
});

test("proof authority rejects invalid public key configuration", () => {
  assert.throws(() =>
    createCommissionProofAuthorityRuntime({
      environment: {
        PLATFORM_JWT_PUBLIC_KEYS: "not-json",
        MARKETPLACE_APPROVAL_PROOF_KEY:
          Buffer.alloc(32, 1).toString("base64"),
      },
    })
  );
});

test("proof authority rejects short proof signing keys", () => {
  assert.throws(() =>
    createCommissionProofAuthorityRuntime({
      environment: {
        PLATFORM_JWT_PUBLIC_KEYS: "{}",
        MARKETPLACE_APPROVAL_PROOF_KEY:
          Buffer.alloc(8, 1).toString("base64"),
      },
    })
  );
});

test("valid RS256 owner receives tenant-bound approval proof", async () => {
  const jwt = require("jsonwebtoken");
  const { generateKeyPairSync } = require("node:crypto");

  const { privateKey, publicKey } = generateKeyPairSync(
    "rsa",
    { modulusLength: 2048 }
  );

  const now = Date.now();
  const effectiveFrom = new Date(now + 3600000).toISOString();

  const token = jwt.sign(
    {
      sub: "platform-owner-1",
      userId: "platform-owner-1",
      scope: "PLATFORM",
      tokenType: "PLATFORM_ACCESS",
    },
    privateKey,
    {
      algorithm: "RS256",
      issuer: "storvex-platform",
      audience: "storvex-platform-web",
      keyid: "test-key-1",
      expiresIn: "5m",
    }
  );

  const environment = {
    PLATFORM_JWT_PUBLIC_KEYS: JSON.stringify({
      "test-key-1": publicKey.export({
        type: "spki",
        format: "pem",
      }),
    }),
    MARKETPLACE_APPROVAL_PROOF_KEY:
      Buffer.alloc(32, 7).toString("base64"),
  };

  const reader = {
    platformUser: {
      async findUnique() {
        return {
          id: "platform-owner-1",
          role: "PLATFORM_OWNER",
          isActive: true,
        };
      },
    },
    marketplaceCommissionPolicy: {
      async findUnique() {
        return {
          id: "policy-1",
          tenantId: "tenant-1",
          status: "DRAFT",
        };
      },
    },
  };

  const runtime = createCommissionProofAuthorityRuntime({
    environment,
    reader,
    now: () => now,
  });

  const proof = await runtime.issueApprovalProof({
    platformAccessToken: token,
    expectedTenantId: "tenant-1",
    policyId: "policy-1",
    effectiveFrom,
  });

  assert.equal(proof.actorId, "platform-owner-1");
  assert.equal(proof.tenantId, "tenant-1");
  assert.equal(proof.policyId, "policy-1");
  assert.equal(proof.effectiveFrom, effectiveFrom);
  assert.match(proof.signature, /^[a-f0-9]{64}$/);

  assert.equal(runtime.financialOperationsEnabled, false);
  assert.equal(runtime.sign, undefined);
});

test("malformed Base64 signing keys are denied", () => {
  const environment = {
    PLATFORM_JWT_PUBLIC_KEYS: "{}",
    MARKETPLACE_APPROVAL_PROOF_KEY:
      Buffer.alloc(32, 7).toString("base64") + "!",
  };

  assert.throws(() =>
    createCommissionProofAuthorityRuntime({
      environment,
    })
  );
});

test("authenticated proof request rejects missing authenticator", async () => {
  const jwt = require("jsonwebtoken");
  const { generateKeyPairSync } = require("node:crypto");

  const pair = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });

  const runtime = createCommissionProofAuthorityRuntime({
    environment: {
      PLATFORM_JWT_PUBLIC_KEYS: JSON.stringify({
        "test-key": pair.publicKey.export({
          type: "spki",
          format: "pem",
        }),
      }),
      MARKETPLACE_APPROVAL_PROOF_KEY:
        Buffer.alloc(32, 7).toString("base64"),
    },
    reader: {
      platformUser: {
        findUnique: async () => null,
      },
      marketplaceCommissionPolicy: {
        findUnique: async () => null,
      },
    },
  });

  await assert.rejects(
    runtime.issueAuthenticatedApprovalProof({
      request: {},
      payload: {},
    }),
    /MARKETPLACE_PROOF_REQUEST_DENIED/
  );
});

test("authenticated proof is issued once and replay is denied", async () => {
  const jwt = require("jsonwebtoken");
  const { createHash, generateKeyPairSync } = require("node:crypto");

  const {
    createMarketplaceServiceAuthentication,
  } = require("../src/isolated/marketplaceServiceAuthentication");

  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });

  const now = Date.now();
  const consumed = new Set();

  const serviceConfig = {
    signingKey: Buffer.alloc(32, 11),
    sender: "platform-issuer",
    receiver: "commission-proof-authority",
    now: () => now,
  };

  const signer = createMarketplaceServiceAuthentication(serviceConfig);

  const verifier = createMarketplaceServiceAuthentication({
    ...serviceConfig,
    consumeNonce: async ({ nonce }) => {
      if (consumed.has(nonce)) return false;
      consumed.add(nonce);
      return true;
    },
  });

  const runtime = createCommissionProofAuthorityRuntime({
    environment: {
      PLATFORM_JWT_PUBLIC_KEYS: JSON.stringify({
        "acceptance-key": publicKey.export({
          type: "spki",
          format: "pem",
        }),
      }),
      MARKETPLACE_APPROVAL_PROOF_KEY:
        Buffer.alloc(32, 7).toString("base64"),
    },
    reader: {
      platformUser: {
        findUnique: async () => ({
          id: "owner-1",
          role: "PLATFORM_OWNER",
          isActive: true,
        }),
      },
      marketplaceCommissionPolicy: {
        findUnique: async () => ({
          id: "policy-1",
          tenantId: "tenant-1",
          status: "DRAFT",
        }),
      },
    },
    now: () => now,
  });

  const token = jwt.sign(
    {
      sub: "owner-1",
      userId: "owner-1",
      scope: "PLATFORM",
      tokenType: "PLATFORM_ACCESS",
    },
    privateKey,
    {
      algorithm: "RS256",
      keyid: "acceptance-key",
      issuer: "storvex-platform",
      audience: "storvex-platform-web",
      expiresIn: "5m",
    }
  );

  const payload = {
    platformAccessToken: token,
    expectedTenantId: "tenant-1",
    policyId: "policy-1",
    effectiveFrom: new Date(now + 3600000).toISOString(),
  };

  const payloadDigest = createHash("sha256")
    .update(JSON.stringify(payload))
    .digest("hex");

  const request = signer.sign({
    operation: "issue-approval-proof",
    payloadDigest,
  });

  const proof = await runtime.issueAuthenticatedApprovalProof({
    request,
    payload,
    authenticator: verifier,
  });

  assert.equal(proof.actorId, "owner-1");
  assert.equal(proof.tenantId, "tenant-1");
  assert.equal(proof.policyId, "policy-1");
  assert.match(proof.signature, /^[0-9a-f]{64}$/);

  await assert.rejects(
    runtime.issueAuthenticatedApprovalProof({
      request,
      payload,
      authenticator: verifier,
    }),
    /MARKETPLACE_SERVICE_AUTH_DENIED/
  );

  await assert.rejects(
    runtime.issueAuthenticatedApprovalProof({
      request: signer.sign({
        operation: "issue-approval-proof",
        payloadDigest,
      }),
      payload: {
        ...payload,
        expectedTenantId: "another-tenant",
      },
      authenticator: verifier,
    }),
    /MARKETPLACE_PROOF_REQUEST_DENIED/
  );
});
