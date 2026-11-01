"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createCommissionFinancialExecutorRuntime,
} = require("../src/isolated/commissionFinancialExecutorRuntime");

function fixture(execute) {
  return createCommissionFinancialExecutorRuntime({
    environment: {
      MARKETPLACE_FINANCIAL_DATABASE_URL:
        "postgresql://restricted:example@localhost:5432/test",
    },
    transactionProvider: {
      async $transaction() {
        throw new Error("DATABASE_MUST_NOT_BE_ACCESSED_BY_MOCK");
      },
    },
    execute,
  });
}

test("public financial approval remains disabled", async () => {
  const runtime = fixture(async () => {
    throw new Error("UNEXPECTED_EXECUTION");
  });

  assert.equal(runtime.financialOperationsEnabled, false);

  await assert.rejects(
    runtime.approveCommissionPolicy({}),
    /MARKETPLACE_FINANCIAL_EXECUTOR_DISABLED/
  );
});

test("internal integration delegates to protected V2 executor", async () => {
  let invoked = 0;

  const runtime = fixture(async input => {
    invoked += 1;

    assert.equal(input.expectedTenantId, "tenant-test");
    assert.equal(input.policyId, "policy-test");
    assert.equal(
      typeof input.transactionProvider.$transaction,
      "function"
    );

    return Object.freeze({
      approvalRecorded: true,
      ledgerPostingAuthorized: false,
      financialOperationsEnabled: false,
    });
  });

  const result = await runtime.executeProtectedApproval({
    actor: {
      platformUserId: "owner-test",
      role: "PLATFORM_OWNER",
    },
    expectedTenantId: "tenant-test",
    policyId: "policy-test",
    effectiveFrom: new Date(Date.now() + 86400000),
    proof: { version: 2 },
  });

  assert.equal(invoked, 1);
  assert.equal(result.approvalRecorded, true);
  assert.equal(result.ledgerPostingAuthorized, false);
  assert.equal(result.financialOperationsEnabled, false);
});

test("missing authorization evidence cannot enter executor", async () => {
  let invoked = 0;

  const runtime = fixture(async () => {
    invoked += 1;
  });

  for (const input of [
    undefined,
    null,
    {},
    [],
    { actor: {} },
    { proof: {} },
  ]) {
    await assert.rejects(
      runtime.executeProtectedApproval(input),
      /MARKETPLACE_FINANCIAL_EXECUTOR_INPUT_DENIED/
    );
  }

  assert.equal(invoked, 0);
});

test("database executor failures propagate without approval", async () => {
  const runtime = fixture(async () => {
    throw new Error("MARKETPLACE_APPROVAL_V2_EXECUTION_FAILED");
  });

  await assert.rejects(
    runtime.executeProtectedApproval({
      actor: { platformUserId: "owner-test" },
      proof: { version: 2 },
    }),
    /MARKETPLACE_APPROVAL_V2_EXECUTION_FAILED/
  );
});

test("unrelated sensitive credentials are rejected", () => {
  assert.throws(
    () => createCommissionFinancialExecutorRuntime({
      environment: {
        MARKETPLACE_FINANCIAL_DATABASE_URL: "restricted-url",
        PLATFORM_JWT_PRIVATE_KEY: "must-not-exist-here",
      },
      transactionProvider: {
        $transaction: async () => {},
      },
    }),
    /STORVEX_RUNTIME_CREDENTIAL_ISOLATION_FAILED/
  );
});
