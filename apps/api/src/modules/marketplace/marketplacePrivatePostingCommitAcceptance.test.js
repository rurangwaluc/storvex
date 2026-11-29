"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createRestrictedFinalizationTransactionRunner
} = require("./marketplacePrivatePgFinalizationTransaction");

const env = {
  NODE_ENV: "development",
  STORVEX_MARKETPLACE_FLW_SANDBOX: "true",
  STORVEX_PRIVATE_FINALIZER_ENABLED: "true",
  STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED: "true",
  FLUTTERWAVE_LIVE_ENABLED: "false"
};

const result = Object.freeze({
  disposition: "NEW",
  ledgerEventId: "synthetic_event",
  evidencePersisted: true,
  ledgerPosted: true,
  journalBalanced: true,
  paymentIntentStatus: "PAID",
  financialReleaseAuthorized: false,
  payoutAuthorized: false
});

function fixture() {
  const commands = [];

  const connect = async () => ({
    async query(sql) {
      commands.push(sql);

      if (sql.includes("pg_catalog.pg_roles")) {
        return {
          rows: [{
            role_name: "synthetic_private_executor",
            rolsuper: false,
            rolbypassrls: false,
            rolcreatedb: false,
            rolcreaterole: false,
            rolreplication: false,
            ledger_insert: false,
            entry_insert: false
          }]
        };
      }

      return { rows: [] };
    },
    release() {
      commands.push("RELEASE");
    }
  });

  return { commands, connect };
}

test("posting remains blocked without approval", async () => {
  const f = fixture();
  const run = createRestrictedFinalizationTransactionRunner({
    env,
    connect: f.connect,
    expectedRole: "synthetic_private_executor",
    postingAdapter: async () => result
  });

  await assert.rejects(
    run(tx => tx.finalizeVerifiedBuyerPayment({
      financialReleaseAuthorized: false,
      payoutAuthorized: false
    })),
    /POSTING_FUNCTION_NOT_APPROVED/
  );

  assert.ok(f.commands.includes("ROLLBACK"));
  assert.ok(!f.commands.includes("COMMIT"));
});

test("approved synthetic transaction commits once", async () => {
  const f = fixture();
  let calls = 0;

  const run = createRestrictedFinalizationTransactionRunner({
    env,
    connect: f.connect,
    expectedRole: "synthetic_private_executor",
    postingApproved: true,
    postingAdapter: async () => {
      calls++;
      return result;
    }
  });

  const outcome = await run(tx =>
    tx.finalizeVerifiedBuyerPayment({
      financialReleaseAuthorized: false,
      payoutAuthorized: false
    })
  );

  assert.equal(outcome.ledgerEventId, "synthetic_event");
  assert.equal(calls, 1);
  assert.equal(f.commands.filter(x => x === "COMMIT").length, 1);
  assert.ok(!f.commands.includes("ROLLBACK"));
});

test("invalid posting evidence rolls back", async () => {
  const f = fixture();

  const run = createRestrictedFinalizationTransactionRunner({
    env,
    connect: f.connect,
    expectedRole: "synthetic_private_executor",
    postingApproved: true,
    postingAdapter: async () => ({
      ...result,
      journalBalanced: false
    })
  });

  await assert.rejects(
    run(tx => tx.finalizeVerifiedBuyerPayment({
      financialReleaseAuthorized: false,
      payoutAuthorized: false
    })),
    /POSTING_RESULT_DENIED/
  );

  assert.ok(f.commands.includes("ROLLBACK"));
  assert.ok(!f.commands.includes("COMMIT"));
});

test("no posting means no commit", async () => {
  const f = fixture();

  const run = createRestrictedFinalizationTransactionRunner({
    env,
    connect: f.connect,
    expectedRole: "synthetic_private_executor",
    postingApproved: true,
    postingAdapter: async () => result
  });

  await assert.rejects(
    run(async () => result),
    /POSTING_NOT_CONNECTED/
  );

  assert.ok(f.commands.includes("ROLLBACK"));
  assert.ok(!f.commands.includes("COMMIT"));
});
