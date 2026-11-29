"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createM3AtomicPaidPostingAdapter
} = require("./marketplaceM3AtomicPaidPostingAdapter");

const request = {
  tenantId: "tenant_1",
  intentId: "intent_1",
  attemptId: "attempt_1",
  providerTransactionId: "1234567",
  reference: "reference123456",
  amount: "125000",
  providerFeeAmount: "2500",
  providerSettlementAmount: "122500",
  currency: "RWF",
  evidenceSource: "FLUTTERWAVE_V3_AUTHENTICATED_GET",
  commissionRateBps: 300,
  financialReleaseAuthorized: false,
  payoutAuthorized: false
};

function fixture({ id = "verified_1", status = "PAID" } = {}) {
  const queries = [];

  return {
    queries,
    client: {
      async query(sql, params) {
        queries.push({ sql, params });

        if (queries.length === 1) {
          return {
            rows: id === null ? [] : [{ verified_id: id }]
          };
        }

        return {
          rows: [{
            disposition: "NEW",
            ledger_event_id: "event_1",
            journal_lines: 3,
            payment_intent_status: status
          }]
        };
      }
    }
  };
}

test("atomic finalizer must confirm PAID", async () => {
  const db = fixture();

  const result = await createM3AtomicPaidPostingAdapter({
    enabled: true
  })({
    client: db.client,
    request
  });

  assert.equal(result.paymentIntentStatus, "PAID");
  assert.equal(result.financialReleaseAuthorized, false);

  assert.match(
    db.queries[1].sql,
    /marketplaceFinalizeVerifiedPaymentM3/
  );
});

test("missing persisted evidence cannot post", async () => {
  const db = fixture({ id: null });

  await assert.rejects(
    createM3AtomicPaidPostingAdapter({ enabled: true })({
      client: db.client,
      request
    }),
    { code: "SVX_M3_ATOMIC_VERIFIED_EVIDENCE_MISSING" }
  );

  assert.equal(db.queries.length, 1);
});

test("PROCESSING result cannot be acknowledged", async () => {
  const db = fixture({ status: "PROCESSING" });

  await assert.rejects(
    createM3AtomicPaidPostingAdapter({ enabled: true })({
      client: db.client,
      request
    }),
    { code: "SVX_M3_ATOMIC_PAID_NOT_CONFIRMED" }
  );
});

test("unapproved financial terms rejected before SQL", async () => {
  const db = fixture();

  await assert.rejects(
    createM3AtomicPaidPostingAdapter({ enabled: true })({
      client: db.client,
      request: {
        ...request,
        commissionRateBps: 500
      }
    }),
    { code: "SVX_M3_ATOMIC_TRUSTED_INPUT_REQUIRED" }
  );

  assert.equal(db.queries.length, 0);
});

test("disabled by default", () => {
  assert.throws(
    () => createM3AtomicPaidPostingAdapter(),
    { code: "SVX_M3_ATOMIC_ADAPTER_DISABLED" }
  );
});
