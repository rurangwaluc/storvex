"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createPrivateBe08PostingAdapter
} = require("./marketplacePrivateBe08PostingAdapter");

const request = Object.freeze({
  tenantId: "tenant_1",
  intentId: "intent_1",
  attemptId: "attempt_1",
  providerTransactionId: "123456789",
  reference: "storvex_checkout_123",
  amount: "115000",
  currency: "RWF",
  providerFeeAmount: "2500",
  providerSettlementAmount: "112500",
  evidenceSource: "FLUTTERWAVE_V3_AUTHENTICATED_GET",
  financialReleaseAuthorized: false,
  payoutAuthorized: false
});

function fixture({
  verified = "verified_1",
  disposition = "NEW",
  journalLines = 3,
  failure = null
} = {}) {
  const calls = [];

  const client = {
    async query(sql, params) {
      calls.push({ sql, params });

      if (failure) throw failure;

      if (sql.includes(
        'FROM public."MarketplaceVerifiedTransaction"'
      )) {
        return {
          rows: verified
            ? [{ verifiedTransactionId: verified }]
            : []
        };
      }

      if (sql.includes(
        "marketplaceFinalizeVerifiedPaymentM3"
      )) {
        return {
          rows: [{
            disposition,
            ledger_event_id: "be08_verified_1",
            journal_lines: journalLines,
            payment_intent_status: "PAID"
          }]
        };
      }

      throw new Error("UNEXPECTED_SQL");
    }
  };

  return { client, calls };
}

test("disabled by default", () => {
  assert.throws(
    () => createPrivateBe08PostingAdapter(),
    /SVX_BE08_ADAPTER_DISABLED/
  );
});

test("resolves verified ID from PostgreSQL", async () => {
  const f = fixture();
  const post = createPrivateBe08PostingAdapter({
    enabled: true
  });

  const result = await post({
    client: f.client,
    request
  });

  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[0].params[0], request.tenantId);
  assert.equal(f.calls[0].params[2], request.attemptId);
  assert.deepEqual(
    f.calls[1].params,
    ["tenant_1", "verified_1"]
  );
  assert.equal(result.ledgerPosted, true);
  assert.equal(result.journalBalanced, true);
  assert.equal(result.paymentIntentStatus, "PAID");
  assert.equal(result.payoutAuthorized, false);
});

test("missing custody denies posting", async () => {
  const f = fixture({ verified: null });
  const post = createPrivateBe08PostingAdapter({
    enabled: true
  });

  await assert.rejects(
    post({ client: f.client, request }),
    /SVX_BE08_VERIFIED_CUSTODY_NOT_FOUND/
  );

  assert.equal(f.calls.length, 1);
});

test("rejects browser-controlled payout", async () => {
  const f = fixture();
  const post = createPrivateBe08PostingAdapter({
    enabled: true
  });

  await assert.rejects(
    post({
      client: f.client,
      request: { ...request, payoutAuthorized: true }
    }),
    /SVX_BE08_POSTING_INPUT_DENIED/
  );

  assert.equal(f.calls.length, 0);
});

test("rejects provider amount mismatch", async () => {
  const f = fixture();
  const post = createPrivateBe08PostingAdapter({
    enabled: true
  });

  await assert.rejects(
    post({
      client: f.client,
      request: {
        ...request,
        providerSettlementAmount: "112000"
      }
    }),
    /SVX_BE08_PROVIDER_AMOUNT_MISMATCH/
  );

  assert.equal(f.calls.length, 0);
});

test("rejects invalid ledger journal", async () => {
  const f = fixture({ journalLines: 1 });
  const post = createPrivateBe08PostingAdapter({
    enabled: true
  });

  await assert.rejects(
    post({ client: f.client, request }),
    /SVX_BE08_POSTING_RESULT_INVALID/
  );
});

test("preserves database denial", async () => {
  const error = Object.assign(
    new Error("42501: permission denied"),
    { code: "42501" }
  );

  const f = fixture({ failure: error });
  const post = createPrivateBe08PostingAdapter({
    enabled: true
  });

  await assert.rejects(
    post({ client: f.client, request }),
    e => e === error
  );
});

test("accepts idempotent ledger disposition", async () => {
  const f = fixture({ disposition: "DUPLICATE" });
  const post = createPrivateBe08PostingAdapter({
    enabled: true
  });

  const result = await post({
    client: f.client,
    request
  });

  assert.equal(result.disposition, "DUPLICATE");
  assert.equal(f.calls.length, 2);
});

test("posted ledger with PROCESSING intent is rejected", async () => {
  const f = fixture();
  const original = f.client.query;
  f.client.query = async (sql, params) => {
    const response = await original(sql, params);
    if (sql.includes("marketplaceFinalizeVerifiedPaymentM3")) {
      response.rows[0].payment_intent_status = "PROCESSING";
    }
    return response;
  };
  const post = createPrivateBe08PostingAdapter({ enabled: true });
  await assert.rejects(
    post({ client: f.client, request }),
    /SVX_BE08_POSTING_RESULT_INVALID/
  );
});

test("all queries parameterized", async () => {
  const f = fixture();
  const post = createPrivateBe08PostingAdapter({
    enabled: true
  });

  await post({ client: f.client, request });

  assert.equal(f.calls.length, 2);

  for (const call of f.calls) {
    assert.ok(Array.isArray(call.params));
    assert.doesNotMatch(
      call.sql,
      /\b(INSERT|UPDATE|DELETE|GRANT|ALTER)\b/i
    );
  }
});
