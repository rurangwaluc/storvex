"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  cancellationDecision,
  refundCapacity,
  partialReversalPreview,
  disputeDecision,
  reconciliationDecision
} = require("../src/modules/marketplace/marketplaceBE09FinancialDecisions");

const base = {
  tenantId: "tenant_a",
  transactionId: "verified_1",
  countryCode: "RW",
  currency: "RWF"
};

test("unpaid cancellation is review-only", () => {
  const x = cancellationDecision({
    tenantId: "tenant_a",
    requestId: "request_1",
    requestStatus: "REQUESTED",
    paymentStatus: "CREATED",
    verifiedPaymentExists: false,
    refundExists: false,
    settlementExists: false
  });

  assert.match(x.disposition, /CANCELLATION_ELIGIBLE/);
  assert.equal(x.financialExecutionAuthorized, false);
});

test("verified payment prevents simple cancellation", () => {
  const x = cancellationDecision({
    tenantId: "tenant_a",
    requestId: "request_1",
    requestStatus: "CONFIRMED",
    paymentStatus: "PROCESSING",
    verifiedPaymentExists: true,
    refundExists: false,
    settlementExists: false
  });

  assert.equal(x.disposition, "FINANCIAL_REVIEW_REQUIRED");
});

test("completed order cancellation denied", () => {
  assert.throws(() => cancellationDecision({
    tenantId: "tenant_a",
    requestId: "request_1",
    requestStatus: "COMPLETED",
    paymentStatus: "PAID",
    verifiedPaymentExists: true,
    refundExists: false,
    settlementExists: false
  }));
});

test("refund reserves available amount exactly", () => {
  const x = refundCapacity({
    ...base,
    grossAmount: "10000",
    priorReservedAmount: "2500",
    proposedAmount: "7500"
  });

  assert.equal(x.remainingAfterProposal, "0");
  assert.equal(x.providerActionAuthorized, false);
});

test("over-refund rejected", () => {
  assert.throws(() => refundCapacity({
    ...base,
    grossAmount: "10000",
    priorReservedAmount: "5000",
    proposedAmount: "5001"
  }), {code: "BE09_REFUND_EXCEEDS_AVAILABLE_AMOUNT"});
});

test("floating point amount rejected", () => {
  assert.throws(() => refundCapacity({
    ...base,
    grossAmount: "10000.5",
    priorReservedAmount: "0",
    proposedAmount: "100"
  }));
});

test("partial refund reverses seller and commission proportionately", () => {
  const x = partialReversalPreview({
    ...base,
    grossAmount: "10000",
    originalCommission: "500",
    previouslyReversedGross: "0",
    previouslyReversedCommission: "0",
    refundAmount: "2500",
    providerRefundVerified: true,
    sellerSettlementExists: false
  });

  assert.equal(x.commissionReversal, "125");
  assert.equal(x.sellerReversal, "2375");
  assert.equal(x.debitTotal, "2500");
  assert.equal(x.creditTotal, "2500");
  assert.equal(x.postingAuthorized, false);
});

test("successive partial reversals remain balanced", () => {
  const first = partialReversalPreview({
    ...base,
    grossAmount: "10000",
    originalCommission: "500",
    previouslyReversedGross: "0",
    previouslyReversedCommission: "0",
    refundAmount: "3333",
    providerRefundVerified: true,
    sellerSettlementExists: false
  });

  const second = partialReversalPreview({
    ...base,
    grossAmount: "10000",
    originalCommission: "500",
    previouslyReversedGross: first.cumulativeReversedGross,
    previouslyReversedCommission:
      first.cumulativeReversedCommission,
    refundAmount: "6667",
    providerRefundVerified: true,
    sellerSettlementExists: false
  });

  assert.equal(second.cumulativeReversedGross, "10000");
  assert.equal(second.cumulativeReversedCommission, "500");
  assert.equal(
    BigInt(first.commissionReversal) +
    BigInt(second.commissionReversal),
    500n
  );
});

test("unverified refund cannot produce reversal", () => {
  assert.throws(() => partialReversalPreview({
    ...base,
    grossAmount: "10000",
    originalCommission: "500",
    previouslyReversedGross: "0",
    previouslyReversedCommission: "0",
    refundAmount: "1000",
    providerRefundVerified: false,
    sellerSettlementExists: false
  }), {code: "BE09_REFUND_VERIFICATION_REQUIRED"});
});

test("settled seller liability blocks automatic reversal", () => {
  assert.throws(() => partialReversalPreview({
    ...base,
    grossAmount: "10000",
    originalCommission: "500",
    previouslyReversedGross: "0",
    previouslyReversedCommission: "0",
    refundAmount: "1000",
    providerRefundVerified: true,
    sellerSettlementExists: true
  }), {code: "BE09_SETTLED_LIABILITY_REQUIRES_REVIEW"});
});

test("dispute requires independently verified evidence", () => {
  assert.throws(() => disputeDecision({
    ...base,
    type: "CHARGEBACK_OPENED",
    verifiedProviderEvidence: false,
    evidenceReference: "dispute_1"
  }), {code: "BE09_PROVIDER_EVIDENCE_REQUIRED"});
});

test("verified chargeback produces a hold, not a payout", () => {
  const x = disputeDecision({
    ...base,
    type: "CHARGEBACK_OPENED",
    verifiedProviderEvidence: true,
    evidenceReference: "dispute_1"
  });

  assert.equal(x.settlementHoldRequired, true);
  assert.equal(x.automaticReversalAuthorized, false);
});

test("reconciliation matches exact amounts", () => {
  const x = reconciliationDecision({
    ...base,
    provider: "FLUTTERWAVE",
    reference: "provider_1",
    expectedAmount: "10000",
    verifiedAmount: "10000",
    independentProviderVerification: true
  });

  assert.equal(x.status, "MATCHED");
});

test("reconciliation mismatch is not silently accepted", () => {
  const x = reconciliationDecision({
    ...base,
    provider: "FLUTTERWAVE",
    reference: "provider_1",
    expectedAmount: "10000",
    verifiedAmount: "9500",
    independentProviderVerification: true
  });

  assert.equal(x.status, "MISMATCHED");
});

test("unverified reconciliation requires review", () => {
  const x = reconciliationDecision({
    ...base,
    provider: "FLUTTERWAVE",
    reference: "provider_1",
    expectedAmount: "10000",
    independentProviderVerification: false
  });

  assert.equal(x.status, "REVIEW_REQUIRED");
});

test("unsupported markets remain disabled", () => {
  assert.throws(() => refundCapacity({
    ...base,
    countryCode: "KE",
    currency: "KES",
    grossAmount: "10000",
    priorReservedAmount: "0",
    proposedAmount: "1000"
  }), {code: "BE09_MARKET_NOT_ENABLED"});
});
