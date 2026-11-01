"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createCommissionFinancialExecutorRuntime,
} = require("../src/isolated/commissionFinancialExecutorRuntime");

const environment = {
  MARKETPLACE_FINANCIAL_DATABASE_URL:
    "synthetic-restricted-financial-url",
};

test("rejects Platform JWT signing credentials", () => {
  assert.throws(() =>
    createCommissionFinancialExecutorRuntime({
      environment: {
        ...environment,
        PLATFORM_JWT_PRIVATE_KEY: "forbidden",
      },
      transactionProvider: {
        $transaction: async () => {},
      },
    })
  );
});

test("rejects proof signing credentials", () => {
  assert.throws(() =>
    createCommissionFinancialExecutorRuntime({
      environment: {
        ...environment,
        MARKETPLACE_APPROVAL_PROOF_KEY: "forbidden",
      },
      transactionProvider: {
        $transaction: async () => {},
      },
    })
  );
});

test("requires a restricted transaction provider", () => {
  assert.throws(() =>
    createCommissionFinancialExecutorRuntime({
      environment,
    })
  );
});

test("does not execute financial transactions", async () => {
  let transactions = 0;

  const runtime = createCommissionFinancialExecutorRuntime({
    environment,
    transactionProvider: {
      async $transaction() {
        transactions++;
      },
    },
  });

  await assert.rejects(
    runtime.approveCommissionPolicy(),
    /MARKETPLACE_FINANCIAL_EXECUTOR_DISABLED/
  );

  assert.equal(transactions, 0);
  assert.equal(runtime.financialOperationsEnabled, false);
});
