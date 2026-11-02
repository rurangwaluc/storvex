"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");

const {
  createMarketplaceCommissionProofAuthority,
} = require(
  "../src/modules/marketplace/marketplaceCommissionProofAuthority"
);

const {
  createMarketplaceCommissionProofApprovalHandler,
} = require(
  "../src/modules/marketplace/marketplaceCommissionProofApprovalHandler"
);

const {
  verifyApprovalProof,
} = require(
  "../src/modules/marketplace/marketplaceCommissionApprovalProof"
);

const JWT_SECRET =
  "fictional-platform-integration-secret-2026";

const SIGNING_KEY = Buffer.alloc(32, 0x47);

function setup({
  role = "PLATFORM_OWNER",
  active = true,
  policyTenant = "tenant-gx",
  policyStatus = "DRAFT",
  tokenOverrides = {},
  failExecution = false,
} = {}) {
  const now = Date.now();
  const effectiveFrom =
    new Date(now + 86400000).toISOString();

  const calls = {
    users: 0,
    policies: 0,
    executions: 0,
    proofs: [],
  };

  const actorId = "owner-gx";
  const policyId = "policy-gx";

  const token = jwt.sign(
    {
      sub: actorId,
      userId: actorId,
      scope: "PLATFORM",
      tokenType: "PLATFORM_ACCESS",
      ...tokenOverrides,
    },
    JWT_SECRET,
    { algorithm: "HS256", expiresIn: "12h" }
  );

  const reader = {
    platformUser: {
      async findUnique({ where }) {
        calls.users++;
        assert.equal(where.id, actorId);

        return {
          id: actorId,
          role,
          isActive: active,
        };
      },
    },

    marketplaceCommissionPolicy: {
      async findUnique({ where }) {
        calls.policies++;
        assert.equal(where.id, policyId);

        return {
          id: policyId,
          tenantId: policyTenant,
          status: policyStatus,
        };
      },
    },
  };

  const authority =
    createMarketplaceCommissionProofAuthority({
      platformJwtSecret: JWT_SECRET,
      proofSigningKey: SIGNING_KEY,
      reader,
      now: () => now,
    });

  const handler =
    createMarketplaceCommissionProofApprovalHandler({
      transactionProvider: {
        async $transaction() {
          throw new Error(
            "Unexpected direct transaction access"
          );
        },
      },

      proofAuthority: authority,

      execute: async ({
        actor,
        policyId: submittedPolicy,
        effectiveFrom: submittedDate,
        proof,
      }) => {
        calls.executions++;
        calls.proofs.push(proof);

        assert.equal(actor.platformUserId, actorId);
        assert.equal(submittedPolicy, policyId);
        assert.equal(
          submittedDate.toISOString(),
          effectiveFrom
        );

        assert.equal(proof.actorId, actorId);
        assert.equal(proof.policyId, policyId);

        assert.equal(
          verifyApprovalProof({
            proof,
            verificationKey: SIGNING_KEY,
            now,
          }),
          true
        );

        if (failExecution) {
          throw new Error("TEST_EXECUTOR_FAILURE");
        }

        // Simulated protected executor result.
        // No database approval is performed.
        return {
          policyId,
          approvalRecorded: true,
          ledgerPostingAuthorized: false,
          financialOperationsEnabled: false,
        };
      },
    });

  async function invoke({
    authorization = `Bearer ${token}`,
    platformRole = role,
    platformActive = active,
    requestedPolicyId = policyId,
    body = { effectiveFrom },
  } = {}) {
    const req = {
      headers: { authorization },
      params: { policyId: requestedPolicyId },
      body,

      platformUser: {
        id: actorId,
        role: platformRole,
        isActive: platformActive,
      },

      marketplaceCommissionApprovalActor: {
        platformUserId: actorId,
        role: "PLATFORM_OWNER",
        transactionRevalidationRequired: true,
        approvalAuthorized: false,
      },
    };

    const response = {
      statusCode: 200,
      headers: {},
      payload: null,

      set(name, value) {
        this.headers[name] = value;
        return this;
      },

      status(code) {
        this.statusCode = code;
        return this;
      },

      json(value) {
        this.payload = value;
        return this;
      },
    };

    await handler(req, response);

    return response;
  }

  return { invoke, calls, policyId };
}

test("real signed owner token reaches verified proof and executor", async () => {
  const { invoke, calls, policyId } = setup();

  const response = await invoke();

  assert.equal(response.statusCode, 200);
  assert.equal(response.payload.policyId, policyId);
  assert.equal(response.payload.status, "APPROVED");

  assert.equal(calls.users, 1);
  assert.equal(calls.policies, 1);
  assert.equal(calls.executions, 1);
  assert.equal(calls.proofs.length, 1);

  assert.equal(
    response.headers["Cache-Control"],
    "no-store"
  );
});

test("forged token never reaches protected execution", async () => {
  const { invoke, calls } = setup();

  const response = await invoke({
    authorization: "Bearer aaa.bbb.ccc",
  });

  assert.notEqual(response.statusCode, 200);
  assert.equal(calls.executions, 0);
});

test("missing token fails closed", async () => {
  const { invoke, calls } = setup();

  const response = await invoke({
    authorization: null,
  });

  assert.equal(response.statusCode, 401);
  assert.equal(calls.users, 0);
  assert.equal(calls.executions, 0);
});

test("administrator cannot approve", async () => {
  const { invoke, calls } = setup({
    role: "PLATFORM_ADMIN",
  });

  const response = await invoke();

  assert.notEqual(response.statusCode, 200);
  assert.equal(calls.executions, 0);
});

test("inactive owner cannot approve", async () => {
  const { invoke, calls } = setup({
    active: false,
  });

  const response = await invoke();

  assert.notEqual(response.statusCode, 200);
  assert.equal(calls.executions, 0);
});

test("invalid tenant association prevents issuance", async () => {
  const { invoke, calls } = setup({
    policyTenant: "",
  });

  const response = await invoke();

  assert.notEqual(response.statusCode, 200);
  assert.equal(calls.executions, 0);
});

test("approved policy cannot be approved again", async () => {
  const { invoke, calls } = setup({
    policyStatus: "APPROVED",
  });

  const response = await invoke();

  assert.notEqual(response.statusCode, 200);
  assert.equal(calls.executions, 0);
});

test("different policy identity fails closed", async () => {
  const { invoke, calls } = setup();

  const response = await invoke({
    requestedPolicyId: "another-policy",
  });

  assert.notEqual(response.statusCode, 200);
  assert.equal(calls.executions, 0);
});

test("untrusted body cannot choose approver", async () => {
  const { invoke, calls } = setup();

  const response = await invoke({
    body: {
      effectiveFrom:
        new Date(Date.now() + 86400000).toISOString(),
      approvedByPlatformUserId: "attacker",
    },
  });

  assert.notEqual(response.statusCode, 200);
  assert.equal(calls.executions, 0);
});

test("executor failure never reports approval", async () => {
  const { invoke, calls } = setup({
    failExecution: true,
  });

  const response = await invoke();

  assert.equal(response.statusCode, 503);
  assert.equal(calls.executions, 1);
  assert.notEqual(response.payload.status, "APPROVED");
});
