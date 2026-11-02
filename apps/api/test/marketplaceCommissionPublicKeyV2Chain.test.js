"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const { generateKeyPairSync } = require("node:crypto");

const {
  createMarketplacePlatformPublicJwtVerifierDraft,
} = require(
  "../src/modules/marketplace/marketplacePlatformPublicJwtVerifierDraft"
);

const {
  createMarketplaceCommissionPublicKeyProofAuthorityV2Draft,
} = require(
  "../src/modules/marketplace/marketplaceCommissionPublicKeyProofAuthorityV2Draft"
);

const {
  createMarketplaceCommissionProofApprovalHandlerV2,
} = require(
  "../src/modules/marketplace/marketplaceCommissionProofApprovalHandlerV2"
);

const {
  executeMarketplaceCommissionProofApprovalV2,
} = require(
  "../src/modules/marketplace/marketplaceCommissionApprovalProofExecutorV2"
);

const {
  verifyApprovalProofV2,
} = require(
  "../src/modules/marketplace/marketplaceCommissionApprovalProofV2"
);

const { publicKey, privateKey } =
  generateKeyPairSync("rsa", { modulusLength: 2048 });

const publicPem = publicKey.export({
  type: "spki",
  format: "pem",
});

const proofKey = Buffer.alloc(32, 0x86);

function platformToken({
  algorithm = "RS256",
  scope = "PLATFORM",
} = {}) {
  const claims = {
    sub: "owner-hy",
    userId: "owner-hy",
    scope,
    tokenType: "PLATFORM_ACCESS",
  };

  return jwt.sign(
    claims,
    algorithm === "RS256"
      ? privateKey
      : "different-symmetric-secret".repeat(3),
    {
      algorithm,
      expiresIn: "12h",
    }
  );
}

function fixture({
  active = true,
  role = "PLATFORM_OWNER",
  tenantId = "tenant-hy",
  dbAccepts = true,
} = {}) {
  const counts = {
    users: 0,
    policies: 0,
    transactions: 0,
    queries: 0,
  };

  const reader = {
    platformUser: {
      async findUnique({ where }) {
        counts.users++;
        assert.equal(where.id, "owner-hy");
        return {
          id: "owner-hy",
          role,
          isActive: active,
        };
      },
    },
    marketplaceCommissionPolicy: {
      async findUnique({ where }) {
        counts.policies++;
        assert.equal(where.id, "policy-hy");
        return {
          id: "policy-hy",
          tenantId,
          status: "DRAFT",
        };
      },
    },
  };

  const tokenVerifier =
    createMarketplacePlatformPublicJwtVerifierDraft({
      publicKey: publicPem,
    });

  const proofAuthority =
    createMarketplaceCommissionPublicKeyProofAuthorityV2Draft({
      tokenVerifier,
      proofSigningKey: proofKey,
      reader,
    });

  const transactionProvider = {
    async $transaction(callback) {
      counts.transactions++;

      const tx = {
        async $queryRaw(strings, ...values) {
          counts.queries++;

          assert.ok(
            strings.join("?").includes(
              "marketplaceApproveCommissionPolicyWithProofV2"
            )
          );

          assert.equal(values.length, 7);

          const [
            policyId,
            targetTenant,
            actorId,
            effectiveFrom,
            nonce,
            expiresAt,
            signature,
          ] = values;

          assert.equal(policyId, "policy-hy");
          assert.equal(targetTenant, "tenant-hy");
          assert.equal(actorId, "owner-hy");

          const proof = {
            version: "STORVEX_APPROVAL_V2",
            actorId,
            tenantId: targetTenant,
            policyId,
            effectiveFrom: new Date(effectiveFrom).toISOString(),
            nonce,
            expiresAt: Number(expiresAt),
            signature,
          };

          assert.equal(
            verifyApprovalProofV2({
              proof,
              verificationKey: proofKey,
              expectedTenantId: "tenant-hy",
            }),
            true
          );

          if (!dbAccepts) {
            throw new Error("DATABASE_APPROVAL_DENIED");
          }

          return [{ policyId }];
        },
      };

      return callback(tx);
    },
  };

  const handler =
    createMarketplaceCommissionProofApprovalHandlerV2({
      proofAuthority,
      transactionProvider,
      execute: executeMarketplaceCommissionProofApprovalV2,
    });

  function request(token = platformToken()) {
    return {
      headers: {
        authorization: `Bearer ${token}`,
      },
      params: {
        tenantId: "tenant-hy",
        policyId: "policy-hy",
      },
      body: {
        effectiveFrom:
          new Date(Date.now() + 86400000).toISOString(),
      },
      platformUser: {
        id: "owner-hy",
        role: "PLATFORM_OWNER",
        isActive: true,
      },
      marketplaceCommissionApprovalActor: {
        platformUserId: "owner-hy",
        role: "PLATFORM_OWNER",
        transactionRevalidationRequired: true,
        approvalAuthorized: false,
      },
    };
  }

  async function invoke(token) {
    let code = 200;
    let body;

    const response = {
      set() {
        return this;
      },
      status(value) {
        code = value;
        return this;
      },
      json(value) {
        body = value;
        return this;
      },
    };

    await handler(request(token), response);

    return { code, body };
  }

  return { invoke, counts };
}

test("RS256 chain reaches V2 executor with valid proof", async () => {
  const f = fixture();
  const result = await f.invoke();

  assert.equal(result.code, 200);
  assert.deepEqual(result.body, {
    tenantId: "tenant-hy",
    policyId: "policy-hy",
    status: "APPROVED",
  });

  assert.equal(f.counts.users, 1);
  assert.equal(f.counts.policies, 1);
  assert.equal(f.counts.transactions, 1);
  assert.equal(f.counts.queries, 1);
});

test("HS256 token cannot enter approval chain", async () => {
  const f = fixture();
  const result = await f.invoke(
    platformToken({ algorithm: "HS256" })
  );

  assert.equal(result.code, 503);
  assert.equal(f.counts.users, 0);
  assert.equal(f.counts.transactions, 0);
});

test("inactive owner cannot reach executor", async () => {
  const f = fixture({ active: false });
  const result = await f.invoke();

  assert.equal(result.code, 503);
  assert.equal(f.counts.transactions, 0);
});

test("wrong database tenant cannot reach executor", async () => {
  const f = fixture({ tenantId: "other-tenant" });
  const result = await f.invoke();

  assert.equal(result.code, 503);
  assert.equal(f.counts.transactions, 0);
});

test("database rejection does not report approval", async () => {
  const f = fixture({ dbAccepts: false });
  const result = await f.invoke();

  assert.equal(result.code, 503);
  assert.notEqual(result.body?.status, "APPROVED");
  assert.equal(f.counts.transactions, 1);
  assert.equal(f.counts.queries, 1);
});

test("demoted owner cannot reach executor", async () => {
  const f = fixture({ role: "PLATFORM_ADMIN" });
  const result = await f.invoke();

  assert.equal(result.code, 503);
  assert.equal(f.counts.transactions, 0);
});

test("wrong token scope cannot reach database", async () => {
  const f = fixture();
  const result = await f.invoke(
    platformToken({ scope: "TENANT" })
  );

  assert.equal(result.code, 503);
  assert.equal(f.counts.users, 0);
  assert.equal(f.counts.transactions, 0);
});
