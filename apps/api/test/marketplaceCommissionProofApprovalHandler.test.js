"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const {
  createMarketplaceCommissionProofApprovalHandler,
} = require(
  "../src/modules/marketplace/marketplaceCommissionProofApprovalHandler"
);

const actor = Object.freeze({
  platformUserId: "owner-test",
  role: "PLATFORM_OWNER",
  transactionRevalidationRequired: true,
  approvalAuthorized: false,
});

const EFFECTIVE = "2030-01-01T00:00:00.000Z";

function fixture({
  authority = true,
  provider = true,
  issueError = false,
  executeError = false,
  issueResult = { signature: "fictional-test-proof" },
} = {}) {
  const calls = [];

  const handler = createMarketplaceCommissionProofApprovalHandler({
    transactionProvider: provider ? {
      async $transaction() {},
    } : null,

    proofAuthority: authority ? {
      async issueApprovalProof(input) {
        calls.push({ kind: "issue", input });
        if (issueError) throw new Error("ISSUER_FAILURE");
        return issueResult;
      },
    } : null,

    async execute(input) {
      calls.push({ kind: "execute", input });

      if (executeError) {
        throw new Error("EXECUTOR_FAILURE");
      }

      return {
        policyId: input.policyId,
        approvalRecorded: true,
        ledgerPostingAuthorized: false,
        financialOperationsEnabled: false,
      };
    },
  });

  async function request({
    requestActor = actor,
    platformUser = {
      id: "owner-test",
      role: "PLATFORM_OWNER",
      isActive: true,
    },
    policyId = "policy-test",
    body = { effectiveFrom: EFFECTIVE },
    authorization = "Bearer header.payload.signature",
  } = {}) {
    const req = {
      marketplaceCommissionApprovalActor: requestActor,
      platformUser,
      params: { policyId },
      body,
      headers: { authorization },
    };

    const res = {
      statusCode: 200,
      headers: {},
      payload: null,
      set(name, value) {
        this.headers[name] = value;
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

  return { calls, request };
}

test("missing proof authority disables approval", async () => {
  const { request, calls } = fixture({ authority: false });
  const res = await request();

  assert.equal(res.statusCode, 503);
  assert.equal(calls.length, 0);
});

test("missing transaction provider disables approval", async () => {
  const { request, calls } = fixture({ provider: false });
  const res = await request();

  assert.equal(res.statusCode, 503);
  assert.equal(calls.length, 0);
});

test("missing actor denied before proof issuance", async () => {
  const { request, calls } = fixture();
  const res = await request({ requestActor: null });

  assert.equal(res.statusCode, 403);
  assert.equal(calls.length, 0);
});

test("untrusted actor denied", async () => {
  const { request, calls } = fixture();

  const res = await request({
    requestActor: {
      ...actor,
      transactionRevalidationRequired: false,
    },
  });

  assert.equal(res.statusCode, 403);
  assert.equal(calls.length, 0);
});

test("actor must match authenticated platform user", async () => {
  const { request, calls } = fixture();

  const res = await request({
    platformUser: {
      id: "other-owner",
      role: "PLATFORM_OWNER",
      isActive: true,
    },
  });

  assert.equal(res.statusCode, 403);
  assert.equal(calls.length, 0);
});

test("demoted or inactive platform user denied", async () => {
  const { request, calls } = fixture();

  for (const platformUser of [
    {
      id: "owner-test",
      role: "PLATFORM_ADMIN",
      isActive: true,
    },
    {
      id: "owner-test",
      role: "PLATFORM_OWNER",
      isActive: false,
    },
  ]) {
    const res = await request({ platformUser });
    assert.equal(res.statusCode, 403);
  }

  assert.equal(calls.length, 0);
});

test("invalid policy rejected before issuance", async () => {
  const { request, calls } = fixture();

  const res = await request({ policyId: "../policy" });

  assert.equal(res.statusCode, 400);
  assert.equal(calls.length, 0);
});

test("client-supplied proof rejected", async () => {
  const { request, calls } = fixture();

  const res = await request({
    body: {
      effectiveFrom: EFFECTIVE,
      proof: { signature: "attacker-controlled" },
    },
  });

  assert.equal(res.statusCode, 400);
  assert.equal(calls.length, 0);
});

test("client-supplied approver rejected", async () => {
  const { request, calls } = fixture();

  const res = await request({
    body: {
      effectiveFrom: EFFECTIVE,
      approvedByPlatformUserId: "other-owner",
    },
  });

  assert.equal(res.statusCode, 400);
  assert.equal(calls.length, 0);
});

test("client-supplied rate rejected", async () => {
  const { request, calls } = fixture();

  const res = await request({
    body: {
      effectiveFrom: EFFECTIVE,
      rateBps: 9999,
    },
  });

  assert.equal(res.statusCode, 400);
  assert.equal(calls.length, 0);
});

test("invalid effective date rejected", async () => {
  const { request, calls } = fixture();

  const res = await request({
    body: {
      effectiveFrom: "2030-02-30T00:00:00.000Z",
    },
  });

  assert.equal(res.statusCode, 400);
  assert.equal(calls.length, 0);
});

test("proof is issued before protected execution", async () => {
  const { request, calls } = fixture();
  const res = await request();

  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.status, "APPROVED");

  assert.deepEqual(
    calls.map(call => call.kind),
    ["issue", "execute"]
  );

  assert.equal(
    calls[0].input.platformAccessToken,
    "header.payload.signature"
  );
  assert.equal(
    Object.hasOwn(calls[0].input, "actor"),
    false
  );
  assert.equal(calls[0].input.policyId, "policy-test");
  assert.equal(
    calls[0].input.effectiveFrom,
    EFFECTIVE
  );

  assert.equal(
    calls[1].input.proof.signature,
    "fictional-test-proof"
  );
});

test("issuer refusal prevents execution", async () => {
  const { request, calls } = fixture({
    issueResult: null,
  });

  const res = await request();

  assert.equal(res.statusCode, 503);
  assert.deepEqual(
    calls.map(call => call.kind),
    ["issue"]
  );
});

test("issuer failure prevents execution", async () => {
  const { request, calls } = fixture({
    issueError: true,
  });

  const res = await request();

  assert.equal(res.statusCode, 503);
  assert.deepEqual(
    calls.map(call => call.kind),
    ["issue"]
  );
});

test("executor failure never reports approval", async () => {
  const { request, calls } = fixture({
    executeError: true,
  });

  const res = await request();

  assert.equal(res.statusCode, 503);
  assert.deepEqual(
    calls.map(call => call.kind),
    ["issue", "execute"]
  );
});

test("responses are not cacheable", async () => {
  const { request } = fixture();
  const res = await request();

  assert.equal(
    res.headers["Cache-Control"],
    "no-store"
  );
});

test("handler does not generate its own signature", () => {
  const source = fs.readFileSync(
    "apps/api/src/modules/marketplace/marketplaceCommissionProofApprovalHandler.js",
    "utf8"
  );

  assert.doesNotMatch(
    source,
    /createHmac|createApprovalProof|signingKey|process\.env/
  );
});

test("production application remains disconnected", () => {
  const app = fs.readFileSync(
    "apps/api/src/app.js",
    "utf8"
  );

  const route = fs.readFileSync(
    "apps/api/src/modules/marketplace/marketplaceCommissionApproval.routes.js",
    "utf8"
  );

  assert.doesNotMatch(
    app,
    /marketplaceCommissionProofApprovalHandler/
  );

  assert.doesNotMatch(
    route,
    /marketplaceCommissionProofApprovalHandler/
  );
});

test("missing bearer token prevents issuance", async () => {
  const { request, calls } = fixture();

  // null intentionally bypasses the helper's default.
  const res = await request({ authorization: null });

  assert.equal(res.statusCode, 401);
  assert.equal(
    res.payload.code,
    "MARKETPLACE_COMMISSION_PLATFORM_TOKEN_REQUIRED"
  );
  assert.equal(calls.length, 0);
});

test("malformed bearer token prevents issuance", async () => {
  const { request, calls } = fixture();

  for (const authorization of [
    "Basic abc",
    "Bearer attacker",
    "Bearer a.b",
    "Bearer a.b.c extra",
  ]) {
    const res = await request({ authorization });
    assert.equal(res.statusCode, 401);
  }

  assert.equal(calls.length, 0);
});

test("authority receives no caller actor object", async () => {
  const { request, calls } = fixture();
  const res = await request();

  assert.equal(res.statusCode, 200);

  assert.deepEqual(
    Object.keys(calls[0].input).sort(),
    ["effectiveFrom", "platformAccessToken", "policyId"]
  );
});
