"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const { VERSION } = require(
  "../src/modules/marketplace/marketplaceCommissionApprovalProofV2"
);

const {
  createMarketplaceCommissionProofApprovalHandlerV2,
} = require(
  "../src/modules/marketplace/marketplaceCommissionProofApprovalHandlerV2"
);

const DATE = "2030-01-01T00:00:00.000Z";

function fixture({
  authorityFail = false,
  executorFail = false,
  returnedTenant = "tenant-hh",
} = {}) {
  const calls = [];

  const proofAuthority = {
    async issueApprovalProof(input) {
      calls.push(["issue", input]);
      if (authorityFail) throw new Error("ISSUER_DENIED");

      return {
        version: VERSION,
        actorId: "owner-hh",
        tenantId: "tenant-hh",
        policyId: "policy-hh",
        effectiveFrom: DATE,
      };
    },
  };

  const transactionProvider = {
    async $transaction() {
      throw new Error("UNEXPECTED_DB_CALL");
    },
  };

  const execute = async input => {
    calls.push(["execute", input]);
    if (executorFail) throw new Error("EXECUTOR_DENIED");

    return {
      tenantId: returnedTenant,
      policyId: "policy-hh",
      approvalRecorded: true,
      ledgerPostingAuthorized: false,
      financialOperationsEnabled: false,
    };
  };

  const handler =
    createMarketplaceCommissionProofApprovalHandlerV2({
      proofAuthority,
      transactionProvider,
      execute,
    });

  async function invoke({
    tenantId = "tenant-hh",
    policyId = "policy-hh",
    authorization = "Bearer header.payload.signature",
    body = { effectiveFrom: DATE },
    role = "PLATFORM_OWNER",
  } = {}) {
    const req = {
      headers: { authorization },
      params: { tenantId, policyId },
      body,
      platformUser: {
        id: "owner-hh",
        role,
        isActive: true,
      },
      marketplaceCommissionApprovalActor: {
        platformUserId: "owner-hh",
        role: "PLATFORM_OWNER",
        transactionRevalidationRequired: true,
        approvalAuthorized: false,
      },
    };

    const res = {
      statusCode: 200,
      payload: null,
      headers: {},
      set(key, value) {
        this.headers[key] = value;
        return this;
      },
      status(value) {
        this.statusCode = value;
        return this;
      },
      json(value) {
        this.payload = value;
        return this;
      },
    };

    await handler(req, res);
    return res;
  }

  return { invoke, calls };
}

test("correct tenant-bound request reaches executor", async () => {
  const f = fixture();
  const res = await f.invoke();

  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.tenantId, "tenant-hh");
  assert.equal(f.calls.length, 2);

  assert.deepEqual(
    f.calls[0][1],
    {
      platformAccessToken: "header.payload.signature",
      expectedTenantId: "tenant-hh",
      policyId: "policy-hh",
      effectiveFrom: DATE,
    }
  );

  assert.equal(
    f.calls[1][1].expectedTenantId,
    "tenant-hh"
  );
});

test("wrong selected tenant cannot execute", async () => {
  const f = fixture();
  const res = await f.invoke({ tenantId: "tenant-other" });

  assert.equal(res.statusCode, 503);
  assert.equal(f.calls.length, 1);
});

test("missing bearer token cannot issue proof", async () => {
  const f = fixture();
  const res = await f.invoke({ authorization: null });

  assert.equal(res.statusCode, 401);
  assert.equal(f.calls.length, 0);
});

test("administrator cannot issue proof", async () => {
  const f = fixture();
  const res = await f.invoke({ role: "PLATFORM_ADMIN" });

  assert.equal(res.statusCode, 403);
  assert.equal(f.calls.length, 0);
});

test("client cannot choose approver or rate", async () => {
  const f = fixture();

  const res = await f.invoke({
    body: {
      effectiveFrom: DATE,
      approvedByPlatformUserId: "attacker",
      rateBps: 9999,
    },
  });

  assert.equal(res.statusCode, 400);
  assert.equal(f.calls.length, 0);
});

test("issuer failure prevents execution", async () => {
  const f = fixture({ authorityFail: true });
  const res = await f.invoke();

  assert.equal(res.statusCode, 503);
  assert.equal(f.calls.length, 1);
});

test("executor failure never reports approval", async () => {
  const f = fixture({ executorFail: true });
  const res = await f.invoke();

  assert.equal(res.statusCode, 503);
  assert.equal(f.calls.length, 2);
});

test("executor tenant substitution is rejected", async () => {
  const f = fixture({ returnedTenant: "tenant-other" });
  const res = await f.invoke();

  assert.equal(res.statusCode, 503);
});

test("missing executor leaves V2 unavailable", async () => {
  const handler =
    createMarketplaceCommissionProofApprovalHandlerV2({
      proofAuthority: {
        issueApprovalProof: async () => ({}),
      },
      transactionProvider: {
        $transaction: async () => {},
      },
    });

  const res = {
    statusCode: 200,
    set() { return this; },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(value) {
      this.payload = value;
      return this;
    },
  };

  await handler({}, res);
  assert.equal(res.statusCode, 503);
});

test("V2 handler remains disconnected from application", () => {
  const app = fs.readFileSync(
    "apps/api/src/app.js", "utf8"
  );

  assert.doesNotMatch(
    app,
    /marketplaceCommissionProofApprovalHandlerV2/
  );
});
