"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");

const {
  createMarketplaceCommissionProofAuthorityV2,
} = require(
  "../src/modules/marketplace/marketplaceCommissionProofAuthorityV2"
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

const JWT_SECRET =
  "fictional-storvex-hl-platform-jwt-test-key";
const PROOF_KEY = Buffer.alloc(32, 0x79);

function setup({
  requestedTenant = "tenant-hl",
  storedTenant = "tenant-hl",
  role = "PLATFORM_OWNER",
  active = true,
  tokenOverride,
  databaseFailure = false,
} = {}) {
  const calls = {
    users: 0,
    policies: 0,
    queries: 0,
  };

  const effectiveFrom =
    new Date(Date.now() + 86400000).toISOString();

  const authority =
    createMarketplaceCommissionProofAuthorityV2({
      platformJwtSecret: JWT_SECRET,
      proofSigningKey: PROOF_KEY,
      reader: {
        platformUser: {
          async findUnique({ where }) {
            calls.users++;
            return {
              id: where.id,
              role,
              isActive: active,
            };
          },
        },
        marketplaceCommissionPolicy: {
          async findUnique({ where }) {
            calls.policies++;
            return {
              id: where.id,
              tenantId: storedTenant,
              status: "DRAFT",
            };
          },
        },
      },
    });

  const transactionProvider = {
    async $transaction(callback) {
      return callback({
        async $queryRaw(strings, ...params) {
          calls.queries++;

          assert.match(
            strings.join("?"),
            /marketplaceApproveCommissionPolicyWithProofV2/
          );
          assert.equal(params.length, 7);

          const [
            policyId,
            tenantId,
            actorId,
            date,
            nonce,
            expiresAt,
            signature,
          ] = params;

          assert.equal(policyId, "policy-hl");
          assert.equal(tenantId, storedTenant);
          assert.equal(actorId, "owner-hl");

          assert.equal(
            verifyApprovalProofV2({
              proof: {
                version: "STORVEX_APPROVAL_V2",
                actorId,
                tenantId,
                policyId,
                effectiveFrom: new Date(date).toISOString(),
                nonce,
                expiresAt: Number(expiresAt),
                signature,
              },
              expectedTenantId: storedTenant,
              verificationKey: PROOF_KEY,
            }),
            true
          );

          if (databaseFailure) {
            throw new Error("TEST_PROTECTED_GATE_FAILED");
          }

          return [{ policyId }];
        },
      });
    },
  };

  const handler =
    createMarketplaceCommissionProofApprovalHandlerV2({
      proofAuthority: authority,
      transactionProvider,
      execute: executeMarketplaceCommissionProofApprovalV2,
    });

  const validToken = jwt.sign(
    {
      sub: "owner-hl",
      userId: "owner-hl",
      scope: "PLATFORM",
      tokenType: "PLATFORM_ACCESS",
    },
    JWT_SECRET,
    {
      algorithm: "HS256",
      expiresIn: "5m",
    }
  );

  async function invoke() {
    const req = {
      headers: {
        authorization:
          `Bearer ${tokenOverride ?? validToken}`,
      },
      params: {
        tenantId: requestedTenant,
        policyId: "policy-hl",
      },
      body: { effectiveFrom },
      platformUser: {
        id: "owner-hl",
        role: "PLATFORM_OWNER",
        isActive: true,
      },
      marketplaceCommissionApprovalActor: {
        platformUserId: "owner-hl",
        role: "PLATFORM_OWNER",
        transactionRevalidationRequired: true,
        approvalAuthorized: false,
      },
    };

    const res = {
      statusCode: 200,
      body: null,
      set() { return this; },
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(value) {
        this.body = value;
        return this;
      },
    };

    await handler(req, res);
    return res;
  }

  return { invoke, calls };
}

test("real JWT and V2 proof reach executor", async () => {
  const f = setup();
  const res = await f.invoke();

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.tenantId, "tenant-hl");
  assert.equal(res.body.policyId, "policy-hl");
  assert.equal(res.body.status, "APPROVED");
  assert.equal(f.calls.queries, 1);
});

test("wrong tenant never reaches execution", async () => {
  const f = setup({ requestedTenant: "tenant-other" });
  const res = await f.invoke();

  assert.equal(res.statusCode, 503);
  assert.equal(f.calls.queries, 0);
});

test("forged JWT never reaches execution", async () => {
  const f = setup({ tokenOverride: "aaa.bbb.ccc" });
  const res = await f.invoke();

  assert.equal(res.statusCode, 503);
  assert.equal(f.calls.queries, 0);
});

test("inactive owner never reaches execution", async () => {
  const f = setup({ active: false });
  const res = await f.invoke();

  assert.equal(res.statusCode, 503);
  assert.equal(f.calls.queries, 0);
});

test("administrator never reaches execution", async () => {
  const f = setup({ role: "PLATFORM_ADMIN" });
  const res = await f.invoke();

  assert.equal(res.statusCode, 503);
  assert.equal(f.calls.queries, 0);
});

test("database rejection cannot report approval", async () => {
  const f = setup({ databaseFailure: true });
  const res = await f.invoke();

  assert.equal(res.statusCode, 503);
  assert.notEqual(res.body?.status, "APPROVED");
  assert.equal(f.calls.queries, 1);
});
