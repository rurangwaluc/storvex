"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  executeMarketplaceCommissionApproval,
} = require(
  "../src/modules/marketplace/marketplaceCommissionApprovalExecutor"
);

const actor = Object.freeze({
  platformUserId: "platform-owner-1",
  role: "PLATFORM_OWNER",
  transactionRevalidationRequired: true,
  approvalAuthorized: false,
});

const effectiveFrom = new Date("2030-01-01T00:00:00Z");

function fixture({
  result = [{ policyId: "policy-1" }],
  failure = null,
} = {}) {
  const calls = [];

  const transactionProvider = {
    async $transaction(callback, options) {
      calls.push({ kind: "transaction", options });

      return callback({
        async $queryRaw(strings, ...parameters) {
          calls.push({
            kind: "query",
            sql: strings.join("?"),
            parameters,
          });

          if (failure) throw failure;
          return result;
        },
      });
    },
  };

  return { calls, transactionProvider };
}

function args(provider) {
  return {
    transactionProvider: provider,
    actor,
    policyId: "policy-1",
    effectiveFrom,
  };
}

async function denied(input, code) {
  await assert.rejects(
    executeMarketplaceCommissionApproval(input),
    error => error?.code === code
  );
}

test("missing transaction provider denied", async () => {
  await denied(
    args(undefined),
    "MARKETPLACE_COMMISSION_APPROVAL_CONNECTION_REQUIRED"
  );
});

test("missing authenticated actor denied", async () => {
  const { transactionProvider } = fixture();

  await denied(
    { ...args(transactionProvider), actor: null },
    "MARKETPLACE_COMMISSION_APPROVAL_INPUT_DENIED"
  );
});

test("platform admin denied before database access", async () => {
  const { transactionProvider, calls } = fixture();

  await denied(
    {
      ...args(transactionProvider),
      actor: { ...actor, role: "PLATFORM_ADMIN" },
    },
    "MARKETPLACE_COMMISSION_APPROVAL_INPUT_DENIED"
  );

  assert.equal(calls.length, 0);
});

test("untrusted or fake-authorized actor denied", async () => {
  const { transactionProvider, calls } = fixture();

  for (const candidate of [
    { ...actor, transactionRevalidationRequired: false },
    { ...actor, approvalAuthorized: true },
    { ...actor, platformUserId: "bad id" },
  ]) {
    await denied(
      {
        ...args(transactionProvider),
        actor: candidate,
      },
      "MARKETPLACE_COMMISSION_APPROVAL_INPUT_DENIED"
    );
  }

  assert.equal(calls.length, 0);
});

test("client-specified approver is denied", async () => {
  const { transactionProvider, calls } = fixture();

  for (const candidate of [
    "another-owner",
    actor.platformUserId,
    null,
  ]) {
    await denied(
      {
        ...args(transactionProvider),
        clientProvidedApprover: candidate,
      },
      "MARKETPLACE_COMMISSION_APPROVAL_INPUT_DENIED"
    );
  }

  assert.equal(calls.length, 0);
});

test("invalid policy and effective date denied", async () => {
  const { transactionProvider, calls } = fixture();

  await denied(
    {
      ...args(transactionProvider),
      policyId: "../policy",
    },
    "MARKETPLACE_COMMISSION_APPROVAL_INPUT_DENIED"
  );

  await denied(
    {
      ...args(transactionProvider),
      effectiveFrom: "2030-01-01",
    },
    "MARKETPLACE_COMMISSION_APPROVAL_INPUT_DENIED"
  );

  assert.equal(calls.length, 0);
});

test("authenticated identity is bound as SQL parameter", async () => {
  const { transactionProvider, calls } = fixture();

  const result = await executeMarketplaceCommissionApproval(
    args(transactionProvider)
  );

  assert.equal(calls.length, 2);
  assert.equal(calls[0].kind, "transaction");
  assert.equal(calls[1].kind, "query");

  assert.match(
    calls[1].sql,
    /marketplaceApproveCommissionPolicy/
  );

  assert.deepEqual(calls[1].parameters, [
    "policy-1",
    "platform-owner-1",
    effectiveFrom,
  ]);

  assert.equal(result.approvalRecorded, true);
  assert.equal(result.ledgerPostingAuthorized, false);
  assert.equal(result.financialOperationsEnabled, false);
  assert.ok(Object.isFrozen(result));
});

test("database rejection fails closed", async () => {
  const { transactionProvider } = fixture({
    failure: new Error("Permission denied"),
  });

  await denied(
    args(transactionProvider),
    "MARKETPLACE_COMMISSION_APPROVAL_EXECUTION_FAILED"
  );
});

test("incorrect database result is rejected", async () => {
  const { transactionProvider } = fixture({
    result: [{ policyId: "another-policy" }],
  });

  await denied(
    args(transactionProvider),
    "MARKETPLACE_COMMISSION_APPROVAL_RESULT_INVALID"
  );
});

test("empty database result is rejected", async () => {
  const { transactionProvider } = fixture({
    result: [],
  });

  await denied(
    args(transactionProvider),
    "MARKETPLACE_COMMISSION_APPROVAL_RESULT_INVALID"
  );
});

test("transaction with no query capability fails closed", async () => {
  const transactionProvider = {
    async $transaction(callback) {
      return callback({});
    },
  };

  await denied(
    args(transactionProvider),
    "MARKETPLACE_COMMISSION_APPROVAL_TRANSACTION_INVALID"
  );
});

test("executor creates no database connection", () => {
  const fs = require("node:fs");
  const path = require("node:path");

  const source = fs.readFileSync(
    path.join(
      __dirname,
      "../src/modules/marketplace/marketplaceCommissionApprovalExecutor.js"
    ),
    "utf8"
  );

  assert.doesNotMatch(
    source,
    /new PrismaClient\(|new Pool\(|new Client\(/
  );

  assert.doesNotMatch(
    source,
    /process\.env\.DATABASE_URL/
  );
});
