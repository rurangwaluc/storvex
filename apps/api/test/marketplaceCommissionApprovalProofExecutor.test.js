"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const {
  createApprovalProof,
} = require(
  "../src/modules/marketplace/marketplaceCommissionApprovalProof"
);

const {
  executeMarketplaceCommissionProofApproval,
} = require(
  "../src/modules/marketplace/marketplaceCommissionApprovalProofExecutor"
);

const KEY = Buffer.alloc(32, 0x41);
const EFFECTIVE = "2030-01-01T00:00:00.000Z";

const actor = Object.freeze({
  platformUserId: "owner-1",
  role: "PLATFORM_OWNER",
  transactionRevalidationRequired: true,
  approvalAuthorized: false,
});

function fixture({
  result = [{ policyId: "policy-1" }],
  failure,
} = {}) {
  const calls = [];

  const provider = {
    async $transaction(callback, options) {
      calls.push({ kind: "transaction", options });

      return callback({
        async $queryRaw(strings, ...params) {
          calls.push({
            kind: "query",
            sql: strings.join("?"),
            params,
          });

          if (failure) throw failure;
          return result;
        },
      });
    },
  };

  const proof = createApprovalProof({
    actorId: "owner-1",
    policyId: "policy-1",
    effectiveFrom: EFFECTIVE,
    signingKey: KEY,
  });

  const input = {
    transactionProvider: provider,
    actor,
    policyId: "policy-1",
    effectiveFrom: new Date(EFFECTIVE),
    proof,
  };

  return { calls, input };
}

async function expectDenied(input, code) {
  await assert.rejects(
    executeMarketplaceCommissionProofApproval(input),
    error => error?.code === code
  );
}

test("valid proof invokes only protected gate", async () => {
  const { input, calls } = fixture();
  const result =
    await executeMarketplaceCommissionProofApproval(input);

  assert.equal(result.approvalRecorded, true);
  assert.equal(result.financialOperationsEnabled, false);
  assert.equal(result.ledgerPostingAuthorized, false);

  assert.equal(calls.length, 2);
  assert.match(
    calls[1].sql,
    /marketplaceApproveCommissionPolicyWithProof/
  );

  assert.doesNotMatch(
    calls[1].sql,
    /"marketplaceApproveCommissionPolicy"\(/
  );

  assert.equal(calls[1].params.length, 6);
  assert.equal(calls[1].params[0], "policy-1");
  assert.equal(calls[1].params[1], "owner-1");
  assert.equal(calls[1].params[3], input.proof.nonce);
  assert.equal(
    calls[1].params[4],
    BigInt(input.proof.expiresAt)
  );
  assert.equal(
    calls[1].params[5],
    input.proof.signature
  );
});

test("missing proof denied before database access", async () => {
  const { input, calls } = fixture();

  await expectDenied(
    { ...input, proof: undefined },
    "MARKETPLACE_APPROVAL_PROOF_INPUT_DENIED"
  );

  assert.equal(calls.length, 0);
});

test("different signed owner denied", async () => {
  const { input, calls } = fixture();

  await expectDenied(
    {
      ...input,
      actor: {
        ...actor,
        platformUserId: "another-owner",
      },
    },
    "MARKETPLACE_APPROVAL_PROOF_MISMATCH"
  );

  assert.equal(calls.length, 0);
});

test("different policy denied", async () => {
  const { input, calls } = fixture();

  await expectDenied(
    {
      ...input,
      policyId: "another-policy",
    },
    "MARKETPLACE_APPROVAL_PROOF_MISMATCH"
  );

  assert.equal(calls.length, 0);
});

test("altered effective date denied", async () => {
  const { input, calls } = fixture();

  await expectDenied(
    {
      ...input,
      effectiveFrom:
        new Date("2031-01-01T00:00:00.000Z"),
    },
    "MARKETPLACE_APPROVAL_PROOF_MISMATCH"
  );

  assert.equal(calls.length, 0);
});

test("invalid actor role denied", async () => {
  const { input, calls } = fixture();

  await expectDenied(
    {
      ...input,
      actor: {
        ...actor,
        role: "PLATFORM_ADMIN",
      },
    },
    "MARKETPLACE_APPROVAL_PROOF_INPUT_DENIED"
  );

  assert.equal(calls.length, 0);
});

test("fake approval authorization denied", async () => {
  const { input, calls } = fixture();

  await expectDenied(
    {
      ...input,
      actor: {
        ...actor,
        approvalAuthorized: true,
      },
    },
    "MARKETPLACE_APPROVAL_PROOF_INPUT_DENIED"
  );

  assert.equal(calls.length, 0);
});

test("malformed signature denied", async () => {
  const { input, calls } = fixture();

  await expectDenied(
    {
      ...input,
      proof: {
        ...input.proof,
        signature: "invalid",
      },
    },
    "MARKETPLACE_APPROVAL_PROOF_MISMATCH"
  );

  assert.equal(calls.length, 0);
});

test("missing provider denied", async () => {
  const { input } = fixture();

  await expectDenied(
    {
      ...input,
      transactionProvider: null,
    },
    "MARKETPLACE_APPROVAL_PROOF_PROVIDER_REQUIRED"
  );
});

test("database failure cannot report approval", async () => {
  const { input } = fixture({
    failure: new Error("permission denied"),
  });

  await expectDenied(
    input,
    "MARKETPLACE_APPROVAL_PROOF_EXECUTION_FAILED"
  );
});

test("incorrect database result rejected", async () => {
  const { input } = fixture({
    result: [{ policyId: "another-policy" }],
  });

  await expectDenied(
    input,
    "MARKETPLACE_APPROVAL_PROOF_RESULT_INVALID"
  );
});

test("expired proof denied before database access", async () => {
  const { input, calls } = fixture();

  await expectDenied(
    {
      ...input,
      proof: {
        ...input.proof,
        expiresAt: 1,
      },
    },
    "MARKETPLACE_APPROVAL_PROOF_EXPIRED"
  );

  assert.equal(calls.length, 0);
});

test("executor does not sign proofs or load keys", () => {
  const source = fs.readFileSync(
    "apps/api/src/modules/marketplace/marketplaceCommissionApprovalProofExecutor.js",
    "utf8"
  );

  assert.doesNotMatch(
    source,
    /createApprovalProof|createHmac|signingKey|process\.env/
  );

  assert.doesNotMatch(
    source,
    /new PrismaClient\(|new Pool\(/
  );
});

test("replacement executor remains outside HTTP", () => {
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
    /marketplaceCommissionApprovalProofExecutor/
  );

  assert.doesNotMatch(
    route,
    /marketplaceCommissionApprovalProofExecutor/
  );
});
