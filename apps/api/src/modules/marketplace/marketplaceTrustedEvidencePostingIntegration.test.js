"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createTrustedEvidencePostingIntegration
} = require("./marketplaceTrustedEvidencePostingIntegration");

const request = Object.freeze({
  tenantId: "tenant_1",
  intentId: "intent_1",
  attemptId: "attempt_1",
  providerTransactionId: "123456789",
  reference: "storvex_checkout_123",
  amount: "115000",
  currency: "RWF",
  commissionRateBps: 300,
  providerFeeAmount: "2500",
  providerSettlementAmount: "112500",
  evidenceSource: "FLUTTERWAVE_V3_AUTHENTICATED_GET",
  financialReleaseAuthorized: false,
  payoutAuthorized: false
});

const evidence = Object.freeze({
  persisted: true,
  custodyPersisted: true,
  providerAuthenticated: true,
  commissionRateBps: 300,
  tenantId: request.tenantId,
  intentId: request.intentId,
  attemptId: request.attemptId,
  providerTransactionId: request.providerTransactionId,
  financialReleaseAuthorized: false,
  payoutAuthorized: false
});

const posted = Object.freeze({
  disposition: "NEW",
  ledgerEventId: "ledger_1",
  evidencePersisted: true,
  ledgerPosted: true,
  journalBalanced: true,
  paymentIntentStatus: "PAID",
  financialReleaseAuthorized: false,
  payoutAuthorized: false
});

const client = {
  async query(sql, params) {
    assert.match(
      sql,
      /MarketplaceVerifiedTransaction/
    );
    assert.ok(Array.isArray(params));
    return { rows: [{ id: "verified_test_1" }] };
  }
};

test("disabled by default", () => {
  assert.throws(
    () => createTrustedEvidencePostingIntegration(),
    /SVX_TRUSTED_INTEGRATION_DISABLED/
  );
});

test("trusted evidence writer is mandatory", () => {
  assert.throws(
    () => createTrustedEvidencePostingIntegration({
      enabled: true
    }),
    /SVX_TRUSTED_EVIDENCE_WRITER_REQUIRED/
  );
});

test("evidence precedes posting on same client", async () => {
  const sequence = [];

  const run = createTrustedEvidencePostingIntegration({
    enabled: true,
    writeVerifiedEvidence: async args => {
      assert.equal(args.client, client);
      sequence.push("EVIDENCE");
      return evidence;
    },
    postVerifiedPayment: async args => {
      assert.equal(args.client, client);
      sequence.push("LEDGER");
      return posted;
    }
  });

  const result = await run({ client, request });

  assert.deepEqual(sequence, ["EVIDENCE", "LEDGER"]);
  assert.equal(result.ledgerPosted, true);
  assert.equal(result.paymentIntentStatus, "PAID");
  assert.equal(result.payoutAuthorized, false);
});

test("unapproved 5% rejected before any write", async () => {
  let calls = 0;

  const run = createTrustedEvidencePostingIntegration({
    enabled: true,
    writeVerifiedEvidence: async () => {
      calls++;
      return evidence;
    },
    postVerifiedPayment: async () => {
      calls++;
      return posted;
    }
  });

  await assert.rejects(
    run({
      client,
      request: {
        ...request,
        commissionRateBps: 500
      }
    }),
    /SVX_TRUSTED_INTEGRATION_INPUT_DENIED/
  );

  assert.equal(calls, 0);
});

test("missing evidence prevents posting", async () => {
  let postedCount = 0;

  const run = createTrustedEvidencePostingIntegration({
    enabled: true,
    writeVerifiedEvidence: async () => null,
    postVerifiedPayment: async () => {
      postedCount++;
      return posted;
    }
  });

  await assert.rejects(
    run({ client, request }),
    /SVX_TRUSTED_EVIDENCE_NOT_ESTABLISHED/
  );

  assert.equal(postedCount, 0);
});

test("cross-tenant evidence prevents posting", async () => {
  let postedCount = 0;

  const run = createTrustedEvidencePostingIntegration({
    enabled: true,
    writeVerifiedEvidence: async () => ({
      ...evidence,
      tenantId: "other_tenant"
    }),
    postVerifiedPayment: async () => {
      postedCount++;
      return posted;
    }
  });

  await assert.rejects(
    run({ client, request }),
    /SVX_TRUSTED_EVIDENCE_NOT_ESTABLISHED/
  );

  assert.equal(postedCount, 0);
});

test("unbalanced journal rejected", async () => {
  const run = createTrustedEvidencePostingIntegration({
    enabled: true,
    writeVerifiedEvidence: async () => evidence,
    postVerifiedPayment: async () => ({
      ...posted,
      journalBalanced: false
    })
  });

  await assert.rejects(
    run({ client, request }),
    /SVX_TRUSTED_LEDGER_POSTING_DENIED/
  );
});


test("writer claim alone cannot authorize ledger posting", async () => {
  let postCalls = 0;

  const unpersistedClient = {
    async query() {
      return { rows: [] };
    }
  };

  const run = createTrustedEvidencePostingIntegration({
    enabled: true,
    writeVerifiedEvidence: async () => evidence,
    postVerifiedPayment: async () => {
      postCalls++;
      return posted;
    }
  });

  await assert.rejects(
    run({
      client: unpersistedClient,
      request
    }),
    /SVX_DATABASE_EVIDENCE_NOT_PERSISTED/
  );

  assert.equal(postCalls, 0);
});
