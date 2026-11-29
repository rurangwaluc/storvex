"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  assertDatabaseScope,
  createM3FinancialWorkerDependencies
} = require("./marketplaceM3FinancialWorkerComposition");

const database = "storvex_m3_accept_20261114_1";
const base = Object.freeze({
  NODE_ENV: "development",
  STORVEX_MARKETPLACE_FLW_SANDBOX: "true",
  FLUTTERWAVE_LIVE_ENABLED: "false",
  STORVEX_M3_FINANCIAL_RECOVERY_ENABLED: "true",
  STORVEX_PRIVATE_FINALIZER_ENABLED: "true",
  STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED: "true",
  STORVEX_M3_RECOVERY_ENABLED: "false",
  STORVEX_M3_PRIVATE_WEBHOOK_HOST_ENABLED: "false",
  STORVEX_MARKETPLACE_FLW_TEST_SECRET: "FLWSECK_TEST-not-a-real-secret",
  STORVEX_M3_ISOLATED_ACCEPTANCE_DATABASE: database,
  STORVEX_M3_WEB05_WORKER_DATABASE_URL:
    `postgresql://storvex_web05_custody_login:queue-secret@127.0.0.1:5432/${database}`,
  STORVEX_M3_FINANCIAL_DATABASE_URL:
    `postgresql://storvex_marketplace_financial_executor:finance-secret@127.0.0.1:5432/${database}`
});

test("accepts only distinct restricted logins on named loopback clone", () => {
  const result = assertDatabaseScope(base);
  assert.equal(result.databaseName, database);
  assert.match(result.queueUrl, /storvex_web05_custody_login/);

  for (const env of [
    { ...base, STORVEX_M3_ISOLATED_ACCEPTANCE_DATABASE: "storvex_local" },
    { ...base, STORVEX_M3_FINANCIAL_DATABASE_URL: base.STORVEX_M3_WEB05_WORKER_DATABASE_URL },
    { ...base, STORVEX_M3_WEB05_WORKER_DATABASE_URL:
      base.STORVEX_M3_WEB05_WORKER_DATABASE_URL.replace("127.0.0.1", "db.internal") },
    { ...base, STORVEX_M3_FINANCIAL_DATABASE_URL:
      base.STORVEX_M3_FINANCIAL_DATABASE_URL.replace(database, "storvex_local") }
  ]) {
    assert.throws(() => assertDatabaseScope(env), {
      code: "SVX_M3_FINANCIAL_DATABASE_SCOPE_DENIED"
    });
  }
});

test("composition attests both physical logins and closes resources", async () => {
  let prismaClosed = 0;
  let poolClosed = 0;
  let released = 0;

  class PrismaClient {
    async $queryRawUnsafe() {
      return [{
        role: "storvex_web05_custody_login",
        superuser: false,
        bypassrls: false,
        inherit: false
      }];
    }
    async $disconnect() { prismaClosed++; }
  }

  class Pool {
    async connect() {
      return {
        async query() {
          return { rows: [{
            role: "storvex_marketplace_financial_executor",
            superuser: false,
            bypassrls: false,
            inherit: false,
            ledger_insert: false
          }] };
        },
        release() { released++; }
      };
    }
    async end() { poolClosed++; }
  }

  const result = await createM3FinancialWorkerDependencies({
    env: base,
    PrismaClient,
    Pool,
    fetchImpl: async () => { throw new Error("provider must not run at bootstrap"); }
  });
  assert.equal(typeof result.finalizer.finalize, "function");
  assert.equal(released, 1);
  await result.close();
  await result.close();
  assert.equal(prismaClosed, 1);
  assert.equal(poolClosed, 1);
});

test("production, live, or concurrent webhook host remains disabled", async () => {
  for (const env of [
    { ...base, NODE_ENV: "production" },
    { ...base, FLUTTERWAVE_LIVE_ENABLED: "true" },
    { ...base, STORVEX_M3_PRIVATE_WEBHOOK_HOST_ENABLED: "true" },
    { ...base, STORVEX_M3_RECOVERY_ENABLED: "true" }
  ]) {
    await assert.rejects(
      createM3FinancialWorkerDependencies({ env }),
      { code: "SVX_M3_FINANCIAL_COMPOSITION_DISABLED" }
    );
  }
});
