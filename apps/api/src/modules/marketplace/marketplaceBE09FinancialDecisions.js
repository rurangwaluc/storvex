"use strict";

/*
 * STORVEX / BE-09
 *
 * Financial decision and accounting preview only.
 *
 * No database writes, provider requests, refunds, transfers,
 * payouts, live financial execution, or permission grants.
 *
 * Real financial effects require independently verified provider
 * evidence and a separately protected transactional executor.
 */

const MAX = 9223372036854775807n;

function reject(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function amount(value, code = "BE09_INVALID_AMOUNT", zero = false) {
  if (
    typeof value !== "string" ||
    !/^(0|[1-9][0-9]*)$/.test(value)
  ) reject(code);

  const n = BigInt(value);
  if (n > MAX || (!zero && n === 0n)) reject(code);
  return n;
}

function identifier(value) {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9_-]{1,100}$/.test(value)
  ) reject("BE09_INVALID_IDENTIFIER");
  return value;
}

function market(value) {
  if (
    !value ||
    value.countryCode !== "RW" ||
    value.currency !== "RWF"
  ) reject("BE09_MARKET_NOT_ENABLED");
}

function frozen(value) {
  return Object.freeze(value);
}

function preview(result) {
  return frozen({
    ...result,
    reviewOnly: true,
    financialExecutionAuthorized: false,
    providerActionAuthorized: false,
    postingAuthorized: false
  });
}

function cancellationDecision({
  tenantId,
  requestId,
  requestStatus,
  paymentStatus,
  verifiedPaymentExists,
  refundExists,
  settlementExists
} = {}) {
  identifier(tenantId);
  identifier(requestId);

  if (typeof verifiedPaymentExists !== "boolean" ||
      typeof refundExists !== "boolean" ||
      typeof settlementExists !== "boolean") {
    reject("BE09_CANCELLATION_EVIDENCE_REQUIRED");
  }

  const terminal = [
    "CANCELLED", "REJECTED", "COMPLETED"
  ];

  if (
    terminal.includes(requestStatus) ||
    ![
      "REQUESTED", "CONFIRMED", "PREPARING",
      "READY_FOR_PICKUP", "OUT_FOR_DELIVERY"
    ].includes(requestStatus)
  ) reject("BE09_CANCELLATION_STATE_DENIED");

  const unpaid = [
    "CREATED", "FAILED", "EXPIRED", "CANCELLED"
  ].includes(paymentStatus);

  const clean = unpaid &&
    !verifiedPaymentExists &&
    !refundExists &&
    !settlementExists;

  return preview({
    tenantId,
    requestId,
    disposition: clean
      ? "CANCELLATION_ELIGIBLE_FOR_PROTECTED_REVALIDATION"
      : "FINANCIAL_REVIEW_REQUIRED",
    requiresProtectedTransaction: true,
    requiresRefundReview: !clean
  });
}

function refundCapacity({
  tenantId,
  transactionId,
  countryCode,
  currency,
  grossAmount,
  priorReservedAmount,
  proposedAmount
} = {}) {
  identifier(tenantId);
  identifier(transactionId);
  market({countryCode, currency});

  const gross = amount(grossAmount);
  const reserved = amount(
    priorReservedAmount,
    "BE09_INVALID_RESERVED_AMOUNT",
    true
  );
  const proposed = amount(proposedAmount);

  if (
    reserved > gross ||
    proposed > gross - reserved
  ) reject("BE09_REFUND_EXCEEDS_AVAILABLE_AMOUNT");

  return preview({
    tenantId,
    transactionId,
    currency,
    grossAmount: gross.toString(),
    reservedAmount: reserved.toString(),
    proposedAmount: proposed.toString(),
    remainingAfterProposal:
      (gross - reserved - proposed).toString(),
    requiresVerifiedProviderRefund: true,
    requiresDatabaseLock: true
  });
}

function partialReversalPreview({
  tenantId,
  transactionId,
  countryCode,
  currency,
  grossAmount,
  originalCommission,
  previouslyReversedGross,
  previouslyReversedCommission,
  refundAmount,
  providerRefundVerified,
  sellerSettlementExists
} = {}) {
  identifier(tenantId);
  identifier(transactionId);
  market({countryCode, currency});

  const gross = amount(grossAmount);
  const commission = amount(
    originalCommission,
    "BE09_INVALID_COMMISSION",
    true
  );
  const priorGross = amount(
    previouslyReversedGross,
    "BE09_INVALID_PREVIOUS_REVERSAL",
    true
  );
  const priorCommission = amount(
    previouslyReversedCommission,
    "BE09_INVALID_PREVIOUS_COMMISSION",
    true
  );
  const refund = amount(refundAmount);

  if (
    typeof providerRefundVerified !== "boolean" ||
    typeof sellerSettlementExists !== "boolean"
  ) reject("BE09_EVIDENCE_REQUIRED");

  if (!providerRefundVerified) {
    reject("BE09_REFUND_VERIFICATION_REQUIRED");
  }

  if (sellerSettlementExists) {
    reject("BE09_SETTLED_LIABILITY_REQUIRES_REVIEW");
  }

  if (
    commission > gross ||
    priorGross > gross ||
    refund > gross - priorGross
  ) reject("BE09_REVERSAL_EXCEEDS_PAYMENT");

  /*
   * Cumulative allocation avoids rounding drift across
   * repeated partial refunds.
   * This is an accounting proposal, not provider evidence.
   */
  const cumulativeGross = priorGross + refund;
  const cumulativeCommission =
    (commission * cumulativeGross + gross / 2n) / gross;

  if (
    priorCommission > commission ||
    priorCommission > cumulativeCommission
  ) reject("BE09_PREVIOUS_COMMISSION_INCONSISTENT");

  const commissionReversal =
    cumulativeCommission - priorCommission;

  const sellerReversal =
    refund - commissionReversal;

  if (
    sellerReversal < 0n ||
    commissionReversal < 0n ||
    sellerReversal + commissionReversal !== refund
  ) reject("BE09_REVERSAL_UNBALANCED");

  const lines = [];

  if (sellerReversal > 0n) {
    lines.push(frozen({
      accountCode: "SELLER_PAYABLE_PENDING",
      side: "DEBIT",
      amount: sellerReversal.toString()
    }));
  }

  if (commissionReversal > 0n) {
    lines.push(frozen({
      accountCode: "PLATFORM_COMMISSION_PENDING",
      side: "DEBIT",
      amount: commissionReversal.toString()
    }));
  }

  lines.push(frozen({
    accountCode: "PROCESSOR_RECEIVABLE",
    side: "CREDIT",
    amount: refund.toString()
  }));

  const debit = lines
    .filter(x => x.side === "DEBIT")
    .reduce((n, x) => n + BigInt(x.amount), 0n);

  const credit = lines
    .filter(x => x.side === "CREDIT")
    .reduce((n, x) => n + BigInt(x.amount), 0n);

  if (debit !== credit || debit !== refund) {
    reject("BE09_REVERSAL_UNBALANCED");
  }

  return preview({
    tenantId,
    transactionId,
    countryCode,
    currency,
    eventType: "VERIFIED_REFUND_REVERSAL_PREVIEW",
    refundAmount: refund.toString(),
    sellerReversal: sellerReversal.toString(),
    commissionReversal: commissionReversal.toString(),
    cumulativeReversedGross: cumulativeGross.toString(),
    cumulativeReversedCommission:
      cumulativeCommission.toString(),
    debitTotal: debit.toString(),
    creditTotal: credit.toString(),
    entries: frozen(lines),
    requiresImmutableNewLedgerEvent: true,
    requiresProtectedDatabaseTransaction: true
  });
}

function disputeDecision({
  tenantId,
  transactionId,
  type,
  verifiedProviderEvidence,
  evidenceReference
} = {}) {
  identifier(tenantId);
  identifier(transactionId);
  identifier(evidenceReference);

  if (![
    "DISPUTE_OPENED",
    "CHARGEBACK_OPENED",
    "DISPUTE_WON",
    "DISPUTE_LOST",
    "CHARGEBACK_REVERSED"
  ].includes(type)) reject("BE09_DISPUTE_TYPE_INVALID");

  if (verifiedProviderEvidence !== true) {
    reject("BE09_PROVIDER_EVIDENCE_REQUIRED");
  }

  return preview({
    tenantId,
    transactionId,
    evidenceReference,
    type,
    disposition: "RESTRICTED_REVIEW_REQUIRED",
    settlementHoldRequired: true,
    automaticReversalAuthorized: false,
    immutableAuditRequired: true
  });
}

function reconciliationDecision({
  tenantId,
  provider,
  reference,
  countryCode,
  currency,
  expectedAmount,
  verifiedAmount,
  independentProviderVerification
} = {}) {
  identifier(tenantId);
  identifier(provider);
  identifier(reference);
  market({countryCode, currency});

  const expected = amount(
    expectedAmount,
    "BE09_INVALID_EXPECTED_AMOUNT",
    true
  );

  if (independentProviderVerification !== true) {
    return preview({
      tenantId,
      provider,
      reference,
      currency,
      status: "REVIEW_REQUIRED",
      reason: "INDEPENDENT_VERIFICATION_MISSING"
    });
  }

  const verified = amount(
    verifiedAmount,
    "BE09_INVALID_VERIFIED_AMOUNT",
    true
  );

  return preview({
    tenantId,
    provider,
    reference,
    currency,
    expectedAmount: expected.toString(),
    verifiedAmount: verified.toString(),
    status: expected === verified
      ? "MATCHED"
      : "MISMATCHED",
    immutableProviderEvidenceRequired: true
  });
}

module.exports = Object.freeze({
  cancellationDecision,
  refundCapacity,
  partialReversalPreview,
  disputeDecision,
  reconciliationDecision
});
