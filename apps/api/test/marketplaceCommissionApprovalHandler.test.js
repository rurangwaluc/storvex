"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createMarketplaceCommissionApprovalHandler,
} = require(
  "../src/modules/marketplace/marketplaceCommissionApprovalHandler"
);

const actor = Object.freeze({
  platformUserId: "owner-1",
  role: "PLATFORM_OWNER",
  transactionRevalidationRequired: true,
  approvalAuthorized: false,
});

const future = "2030-01-01T00:00:00.000Z";

function fixture({
  provider = { $transaction: async () => {} },
  approvalResult = {
    policyId: "policy-1",
    approvalRecorded: true,
    ledgerPostingAuthorized: false,
    financialOperationsEnabled: false,
  },
  error = null,
} = {}) {
  const calls = [];

  const handler = createMarketplaceCommissionApprovalHandler({
    transactionProvider: provider,
    async execute(input) {
      calls.push(input);
      if (error) throw error;
      return approvalResult;
    },
  });

  async function request({
    requestActor = actor,
    policyId = "policy-1",
    body = { effectiveFrom: future },
  } = {}) {
    const req = {
      marketplaceCommissionApprovalActor: requestActor,
      params: { policyId },
      body,
    };

    const res = {
      headers: {},
      statusCode: 200,
      payload: null,
      set(key, value) {
        this.headers[key] = value;
        return this;
      },
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.payload = payload;
        return this;
      },
    };

    await handler(req, res);
    return res;
  }

  return { request, calls };
}

test("missing provider keeps approval disabled", async () => {
  const { request, calls } = fixture({ provider: null });
  const result = await request();

  assert.equal(result.statusCode, 503);
  assert.equal(
    result.payload.code,
    "MARKETPLACE_COMMISSION_APPROVAL_NOT_ENABLED"
  );
  assert.equal(calls.length, 0);
});

test("missing authenticated actor is denied", async () => {
  const { request, calls } = fixture();

  const result = await request({ requestActor: null });

  assert.equal(result.statusCode, 403);
  assert.equal(calls.length, 0);
});

test("platform admin context is denied", async () => {
  const { request, calls } = fixture();

  const result = await request({
    requestActor: { ...actor, role: "PLATFORM_ADMIN" },
  });

  assert.equal(result.statusCode, 403);
  assert.equal(calls.length, 0);
});

test("unvalidated actor context is denied", async () => {
  const { request, calls } = fixture();

  const result = await request({
    requestActor: {
      ...actor,
      transactionRevalidationRequired: false,
    },
  });

  assert.equal(result.statusCode, 403);
  assert.equal(calls.length, 0);
});

test("invalid policy identifiers are denied", async () => {
  const { request, calls } = fixture();

  for (const policyId of ["", "bad id", "../policy"]) {
    const result = await request({ policyId });
    assert.equal(result.statusCode, 400);
  }

  assert.equal(calls.length, 0);
});

test("request body cannot select approver", async () => {
  const { request, calls } = fixture();

  const result = await request({
    body: {
      effectiveFrom: future,
      approvedByPlatformUserId: "owner-2",
    },
  });

  assert.equal(result.statusCode, 400);
  assert.equal(calls.length, 0);
});

test("unknown request body fields are rejected", async () => {
  const { request, calls } = fixture();

  const result = await request({
    body: {
      effectiveFrom: future,
      rateBps: 9999,
    },
  });

  assert.equal(result.statusCode, 400);
  assert.equal(calls.length, 0);
});

test("invalid effective dates are rejected", async () => {
  const { request, calls } = fixture();

  for (const effectiveFrom of [
    null,
    "not-a-date",
    "2026-01-01T00:00:00.000Z",
    "2030-02-30T00:00:00.000Z",
    "2030-01-01",
  ]) {
    const result = await request({
      body: { effectiveFrom },
    });

    assert.equal(result.statusCode, 400);
  }

  assert.equal(calls.length, 0);
});

test("valid handler passes server-established identity", async () => {
  const { request, calls } = fixture();

  const result = await request();

  assert.equal(result.statusCode, 200);
  assert.equal(result.payload.status, "APPROVED");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].actor, actor);
  assert.equal(calls[0].policyId, "policy-1");
  assert.equal(
    calls[0].effectiveFrom.toISOString(),
    future
  );
  assert.equal(
    calls[0].clientProvidedApprover,
    undefined
  );
});

test("executor failures do not report approval", async () => {
  const { request } = fixture({
    error: new Error("Database unavailable"),
  });

  const result = await request();

  assert.equal(result.statusCode, 503);
  assert.equal(
    result.payload.code,
    "MARKETPLACE_COMMISSION_APPROVAL_FAILED"
  );
});

test("incorrect executor result is rejected", async () => {
  const { request } = fixture({
    approvalResult: {
      policyId: "another-policy",
      approvalRecorded: true,
      ledgerPostingAuthorized: false,
      financialOperationsEnabled: false,
    },
  });

  const result = await request();
  assert.equal(result.statusCode, 503);
});

test("response is non-cacheable", async () => {
  const { request } = fixture();
  const result = await request();

  assert.equal(
    result.headers["Cache-Control"],
    "no-store"
  );
});

test("legacy handler is not used by the mounted protected route", () => {
  const fs = require("node:fs");

  const app = fs.readFileSync(
    "apps/api/src/app.js", "utf8"
  );

  const route = fs.readFileSync(
    "apps/api/src/modules/marketplace/marketplaceCommissionApproval.routes.js",
    "utf8"
  );

  assert.match(
    app,
    /marketplaceCommissionApproval\.routes/
  );

  assert.doesNotMatch(
    route,
    /marketplaceCommissionApprovalHandler/
  );
});
