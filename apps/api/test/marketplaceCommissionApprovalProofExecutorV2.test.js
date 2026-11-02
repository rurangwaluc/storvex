"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const {
  createApprovalProofV2,
} = require(
  "../src/modules/marketplace/marketplaceCommissionApprovalProofV2"
);

const {
  executeMarketplaceCommissionProofApprovalV2,
} = require(
  "../src/modules/marketplace/marketplaceCommissionApprovalProofExecutorV2"
);

const KEY = Buffer.alloc(32, 0x76);

function fixture({
  expectedTenantId = "tenant-hk",
  mutateProof,
  result = [{ policyId: "policy-hk" }],
  failure = false,
} = {}) {
  const calls = [];
  const effectiveFrom = new Date(Date.now() + 86400000);
  const proof = createApprovalProofV2({
    actorId: "owner-hk",
    tenantId: "tenant-hk",
    policyId: "policy-hk",
    effectiveFrom: effectiveFrom.toISOString(),
    signingKey: KEY,
  });

  const provider = {
    async $transaction(callback, options) {
      calls.push(["transaction", options]);
      return callback({
        async $queryRaw(strings, ...params) {
          calls.push(["query", strings.join("?"), params]);
          if (failure) throw new Error("TEST_DB_FAILED");
          return result;
        },
      });
    },
  };

  const input = {
    transactionProvider: provider,
    actor: {
      platformUserId: "owner-hk",
      role: "PLATFORM_OWNER",
      transactionRevalidationRequired: true,
      approvalAuthorized: false,
    },
    expectedTenantId,
    policyId: "policy-hk",
    effectiveFrom,
    proof: mutateProof ? mutateProof(proof) : proof,
  };

  return { input, calls };
}

async function rejected(f, code) {
  await assert.rejects(
    executeMarketplaceCommissionProofApprovalV2(f.input),
    { code }
  );
}

test("valid V2 proof invokes exactly one protected query", async () => {
  const f = fixture();
  const result =
    await executeMarketplaceCommissionProofApprovalV2(f.input);

  assert.equal(result.policyId, "policy-hk");
  assert.equal(result.tenantId, "tenant-hk");
  assert.equal(result.approvalRecorded, true);
  assert.equal(result.financialOperationsEnabled, false);
  assert.equal(result.ledgerPostingAuthorized, false);

  assert.equal(f.calls.length, 2);
  assert.match(
    f.calls[1][1],
    /marketplaceApproveCommissionPolicyWithProofV2/
  );
  assert.equal(f.calls[1][2].length, 7);
  assert.equal(f.calls[1][2][0], "policy-hk");
  assert.equal(f.calls[1][2][1], "tenant-hk");
  assert.equal(f.calls[1][2][2], "owner-hk");
});

test("different selected tenant is denied before DB", async () => {
  const f = fixture({ expectedTenantId: "other-tenant" });
  await rejected(f, "MARKETPLACE_APPROVAL_V2_PROOF_MISMATCH");
  assert.equal(f.calls.length, 0);
});

test("altered signed tenant is denied", async () => {
  const f = fixture({
    mutateProof: proof => ({
      ...proof, tenantId: "other-tenant",
    }),
  });
  await rejected(f, "MARKETPLACE_APPROVAL_V2_PROOF_MISMATCH");
  assert.equal(f.calls.length, 0);
});

test("altered policy identity is denied", async () => {
  const f = fixture();
  f.input.policyId = "other-policy";
  await rejected(f, "MARKETPLACE_APPROVAL_V2_PROOF_MISMATCH");
  assert.equal(f.calls.length, 0);
});

test("altered owner identity is denied", async () => {
  const f = fixture();
  f.input.actor.platformUserId = "another-owner";
  await rejected(f, "MARKETPLACE_APPROVAL_V2_PROOF_MISMATCH");
  assert.equal(f.calls.length, 0);
});

test("V1 proof cannot execute V2 approval", async () => {
  const f = fixture({
    mutateProof: proof => ({
      ...proof, version: "STORVEX_APPROVAL_V1",
    }),
  });
  await rejected(f, "MARKETPLACE_APPROVAL_V2_PROOF_MISMATCH");
  assert.equal(f.calls.length, 0);
});

test("missing database provider denies approval", async () => {
  const f = fixture();
  f.input.transactionProvider = null;
  await rejected(f, "MARKETPLACE_APPROVAL_V2_PROVIDER_REQUIRED");
  assert.equal(f.calls.length, 0);
});

test("invalid signed payload is denied", async () => {
  const f = fixture({
    mutateProof: proof => ({
      ...proof, nonce: "not-a-valid-nonce",
    }),
  });
  await rejected(f, "MARKETPLACE_APPROVAL_V2_PROOF_INVALID");
  assert.equal(f.calls.length, 0);
});

test("database failure never reports approval", async () => {
  const f = fixture({ failure: true });
  await rejected(f, "MARKETPLACE_APPROVAL_V2_EXECUTION_FAILED");
});

test("unexpected database result is rejected", async () => {
  const f = fixture({ result: [{ policyId: "other-policy" }] });
  await rejected(f, "MARKETPLACE_APPROVAL_V2_RESULT_INVALID");
});

test("V2 executor has no signing or HTTP integration", () => {
  const source = fs.readFileSync(
    "apps/api/src/modules/marketplace/marketplaceCommissionApprovalProofExecutorV2.js",
    "utf8"
  );
  const app = fs.readFileSync(
    "apps/api/src/app.js",
    "utf8"
  );

  assert.doesNotMatch(source, /createApprovalProofV2|createHmac|signPayload/);
  assert.doesNotMatch(source, /process\.env/);
  assert.doesNotMatch(app, /marketplaceCommissionApproval\.routes/);
});
