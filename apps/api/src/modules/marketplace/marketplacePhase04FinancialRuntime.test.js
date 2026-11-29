"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createPhase04FinancialRuntime
} = require("./marketplacePhase04FinancialRuntime");

const env = Object.freeze({
  NODE_ENV: "development",
  STORVEX_MARKETPLACE_FLW_SANDBOX: "true",
  STORVEX_PRIVATE_FINALIZER_ENABLED: "true",
  STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED: "false",
  FLUTTERWAVE_LIVE_ENABLED: "false"
});

const deps = {
  enabled: true,
  postingApproved: false,
  env,
  expectedRole: "synthetic_financial_executor",
  connect: async () => {
    throw Error("DATABASE_SHOULD_NOT_BE_CALLED");
  },
  loadExpected: async () => null,
  verifyProvider: async () => null,
  // The PostgreSQL evidence writer is now built
  // inside the runtime, not injected by callers.
};

test("disabled by default", () => {
  assert.throws(
    () => createPhase04FinancialRuntime(),
    /SVX_PHASE04_RUNTIME_DISABLED/
  );
});

test("restricted database connection is mandatory", () => {
  const { connect, ...withoutConnection } = deps;

  assert.throws(
    () => createPhase04FinancialRuntime(withoutConnection),
    /SVX_PHASE04_TRUSTED_DEPENDENCY_MISSING/
  );
});

test("runtime uses installed PostgreSQL evidence writer", () => {
  const fs = require("node:fs");
  const source = fs.readFileSync(
    require.resolve("./marketplacePhase04FinancialRuntime"),
    "utf8"
  );

  assert.match(
    source,
    /createPhase04VerifiedEvidenceWriter\(\{/
  );

  assert.doesNotMatch(
    source,
    /\bwriteVerifiedEvidence\s*[,}]\s*=\s*\{\}/
  );
});

test("live runtime rejected", () => {
  assert.throws(
    () => createPhase04FinancialRuntime({
      ...deps,
      env: {
        ...env,
        FLUTTERWAVE_LIVE_ENABLED: "true"
      }
    }),
    /SVX_PHASE04_RUNTIME_DISABLED/
  );
});

test("private finalizer constructed without activation", () => {
  const runtime=createPhase04FinancialRuntime(deps);

  assert.equal(typeof runtime.finalize,"function");
});

test("missing trusted custody fails before provider call", async () => {
  const runtime=createPhase04FinancialRuntime(deps);

  await assert.rejects(
    runtime.finalize({
      tenantId:"synthetic_tenant",
      attemptId:"synthetic_attempt"
    })
  );
});

test("browser-supplied financial request is denied", async () => {
  const runtime=createPhase04FinancialRuntime(deps);

  await assert.rejects(
    runtime.finalize({
      tenantId:"synthetic_tenant",
      attemptId:"synthetic_attempt",
      commissionRateBps:500,
      payoutAuthorized:true
    })
  );
});
