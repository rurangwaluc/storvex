"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  EXPECTED_SQL,
  createM3CommittedPaymentLoader
} = require("./marketplaceM3CommittedPaymentLoader");

const row = Object.freeze({
  tenantId: "tenant_1",
  attemptId: "attempt_1",
  intentId: "intent_1",
  reference: "reference_123456",
  transactionId: "1234567",
  amount: "125000",
  commissionBaseAmount: "100000",
  commissionPolicyId: "policy_1",
  commissionRateBps: 300,
  commissionBaseKind: "ITEM_SUBTOTAL",
  intentStatus: "PROCESSING",
  attemptStatus: "PENDING",
  countryCode: "RW",
  currency: "RWF"
});

function setup({ payment = row, role = "storvex_marketplace_financial_executor" } = {}) {
  let releases = 0;
  const queries = [];
  const client = {
    async query(sql, params) {
      queries.push({ sql, params });
      if (queries.length === 1 && !params) {
        return { rows: [{
          role_name: role,
          rolsuper: false,
          rolbypassrls: false,
          rolcreaterole: false,
          rolcreatedb: false
        }] };
      }
      return { rows: payment ? [payment] : [] };
    },
    release() { releases++; }
  };
  return {
    client,
    queries,
    released: () => releases,
    load: createM3CommittedPaymentLoader({
      connect: async () => client,
      expectedRole: "storvex_marketplace_financial_executor"
    })
  };
}

test("loads exact committed 3% seller-fee terms", async () => {
  const fixture = setup();
  const result = await fixture.load({
    tenantId: "tenant_1",
    attemptId: "attempt_1"
  });

  assert.equal(result.source, "RESTRICTED_POSTGRES_COMMITTED_CUSTODY");
  assert.equal(result.amount, "125000");
  assert.equal(result.commissionBaseAmount, "100000");
  assert.equal(result.commissionRateBps, 300);
  assert.equal(result.approvedFeeBearer, "SELLER");
  assert.equal(result.postingAuthorized, false);
  assert.equal(result.payoutAuthorized, false);
  assert.equal(fixture.released(), 1);
  assert.deepEqual(fixture.queries[1].params, ["tenant_1", "attempt_1"]);
  assert.match(EXPECTED_SQL, /"commissionApprovedAt" IS NOT NULL/);
  assert.match(EXPECTED_SQL, /"feeBearer" = 'SELLER'/);
});

test("transaction-scoped recheck reuses trusted transaction", async () => {
  const fixture = setup();
  let calls = 0;
  const tx = {
    async query(sql, params) {
      calls++;
      assert.equal(sql, EXPECTED_SQL);
      assert.deepEqual(params, ["tenant_1", "attempt_1"]);
      return { rows: [{ ...row, attemptStatus: "VERIFIED" }] };
    }
  };
  const result = await fixture.load({
    tenantId: "tenant_1",
    attemptId: "attempt_1",
    tx
  });
  assert.equal(result.attemptStatus, "VERIFIED");
  assert.equal(calls, 1);
  assert.equal(fixture.released(), 0);
});

test("wrong login role fails closed and releases connection", async () => {
  const fixture = setup({ role: "storvex_user" });
  await assert.rejects(
    fixture.load({ tenantId: "tenant_1", attemptId: "attempt_1" }),
    { code: "SVX_M3_EXPECTED_PAYMENT_ROLE_UNTRUSTED" }
  );
  assert.equal(fixture.queries.length, 1);
  assert.equal(fixture.released(), 1);
});

test("missing or changed financial custody is not synthesized", async () => {
  const missing = setup({ payment: null });
  await assert.rejects(
    missing.load({ tenantId: "tenant_1", attemptId: "attempt_1" }),
    { code: "SVX_M3_EXPECTED_PAYMENT_NOT_FOUND" }
  );

  const changed = setup({ payment: { ...row, commissionRateBps: 500 } });
  await assert.rejects(
    changed.load({ tenantId: "tenant_1", attemptId: "attempt_1" }),
    { code: "SVX_M3_EXPECTED_PAYMENT_UNTRUSTED" }
  );
});

test("invalid identifiers are rejected before connecting", async () => {
  let connections = 0;
  const load = createM3CommittedPaymentLoader({
    connect: async () => { connections++; },
    expectedRole: "storvex_marketplace_financial_executor"
  });
  await assert.rejects(
    load({ tenantId: "tenant_1", attemptId: "../attempt" }),
    { code: "SVX_M3_EXPECTED_PAYMENT_ID_INVALID" }
  );
  assert.equal(connections, 0);
});
