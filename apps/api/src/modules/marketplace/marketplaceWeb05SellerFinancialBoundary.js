"use strict";

/*
 * WEB-05 seller financial display boundary, intentionally NOT an API route.
 * This does not query ledger tables, attest to payment evidence, authorize a
 * seller, or enable finance. Its only job is to convert approved financial
 * read results into a safe public shape; unknown/incomplete results fail shut.
 * Only a separately audited protected SQL reader may construct the evidence.
 */
const EMPTY = "NOT_AVAILABLE";
const allowedSettlementStates = new Set([
  "PENDING", "ELIGIBLE", "PROCESSING", "COMPLETED", "FAILED", "CANCELLED",
]);
const CURRENCY = /^[A-Z]{3}$/;
const INTEGER = /^(0|[1-9][0-9]*)$/;

function unavailable(currency = null) {
  return Object.freeze({
    verified: false,
    currency,
    storvexFee: null,
    netPayable: null,
    settlementAmount: null,
    settlementStatus: EMPTY,
    canRequestPayout: false,
    canApproveSettlement: false,
    message: "Verified financial information is not available yet.",
  });
}

function parseAmount(value) {
  // JSON-facing amounts are exact nonnegative integer strings, never floats.
  if (typeof value !== "string" || !INTEGER.test(value)) return null;
  try {
    const amount = BigInt(value);
    if (amount > 9223372036854775807n) return null;
    return amount;
  } catch {
    return null;
  }
}

function cleanCurrency(value) {
  return typeof value === "string" && CURRENCY.test(value) ? value : null;
}

function formatVerifiedSellerFinancialEvidence(input, expectedTenantId) {
  // This utility does not establish evidence authenticity. Until a reviewed,
  // restricted executor provides the full contract, DO NOT call it with
  // browser inputs, draft calculators, or unverified Prisma rows.
  if (typeof expectedTenantId !== "string" || !expectedTenantId.trim())
    throw new TypeError("Server-owned tenant required");
  if (!input || typeof input !== "object" || Array.isArray(input)) return unavailable();
  const currency = cleanCurrency(input.currency);
  if (!currency || input.tenantId !== expectedTenantId) return unavailable();
  if (input.authoritativeEvidenceVerified !== true ||
      input.source !== "RESTRICTED_FINANCIAL_READER" ||
      input.paymentVerified !== true ||
      input.ledgerBalanced !== true ||
      input.ledgerPosted !== true ||
      input.accountRegistryVerified !== true ||
      input.settlementReconciled !== true) return unavailable(currency);
  const fee = parseAmount(input.storvexFee);
  const payable = parseAmount(input.netPayable);
  const settled = parseAmount(input.settlementAmount);
  if (fee === null || payable === null || settled === null ||
      !allowedSettlementStates.has(input.settlementStatus) ||
      settled > payable) return unavailable(currency);
  if (input.settlementStatus === "COMPLETED" &&
      (input.transferVerified !== true || !input.transferCompletedAt))
    return unavailable(currency);
  if (input.settlementStatus !== "COMPLETED" && settled > 0n)
    return unavailable(currency);
  return Object.freeze({
    verified: true,
    currency,
    storvexFee: fee.toString(),
    netPayable: payable.toString(),
    settlementAmount: settled.toString(),
    settlementStatus: input.settlementStatus,
    canRequestPayout: false,
    canApproveSettlement: false,
    message: null,
  });
}

function createSellerFinancialReadBoundary({ enabled = false, restrictedReader } = {}) {
  return Object.freeze({
    async read({ tenantId, requestId } = {}) {
      if (typeof tenantId !== "string" || !tenantId.trim() ||
          typeof requestId !== "string" || !requestId.trim())
        throw new TypeError("Server-owned tenant and request required");
      if (enabled !== true || typeof restrictedReader !== "function")
        return unavailable();
      try {
        // Restricted reader must itself enforce live session authorization,
        // tenant/request ownership and database role/grant restrictions.
        const evidence = await restrictedReader({tenantId, requestId});
        return formatVerifiedSellerFinancialEvidence(evidence, tenantId);
      } catch {
        return unavailable();
      }
    },
  });
}


// M6: Recorded accounting is not settlement verification.
function recordedAccountingEnabled(env = process.env) {
  if (
    env.NODE_ENV !== "development" ||
    env.STORVEX_WEB05_FINANCIAL_READ_ENABLED !== "true" ||
    env.STORVEX_M6_RECORDED_ACCOUNTING_READ_ENABLED !== "true" ||
    env.FLUTTERWAVE_LIVE_ENABLED !== "false" ||
    env.STORVEX_MARKETPLACE_FLW_LIVE_ENABLED !== "false" ||
    env.STORVEX_M6_LIVE_PILOT_ENABLED !== "false"
  ) return false;

  try {
    const primary = new URL(env.DATABASE_URL);
    const restricted = new URL(
      env.STORVEX_WEB05_RESTRICTED_DATABASE_URL
    );
    const database =
      "/storvex_m6_genuine_test_20261125_273de3";

    return primary.pathname === database &&
      restricted.pathname === database &&
      (
        restricted.username === "storvex_web05_runtime" ||
        restricted.username ===
          "storvex_m6_seller_financial_read"
      ) &&
      primary.hostname === restricted.hostname &&
      (primary.port || "5432") ===
        (restricted.port || "5432");
  } catch {
    return false;
  }
}

function formatRecordedAccounting(input, tenantId, orderId) {
  if (!input ||
      input.source !== "RESTRICTED_RECORDED_ACCOUNTING" ||
      input.tenantId !== tenantId ||
      input.orderId !== orderId ||
      input.currency !== "RWF" ||
      input.commissionRateBps !== 300 ||
      input.paymentRecorded !== true ||
      input.ledgerPosted !== true ||
      input.ledgerBalanced !== true ||
      input.settlementStatus !== "PENDING" ||
      input.settlementReconciled !== false ||
      input.financialReleaseAuthorized !== false ||
      input.payoutAuthorized !== false)
    return unavailable();

  const gross = parseAmount(input.gross);
  const processing = parseAmount(input.providerFeeAmount);
  const commission = parseAmount(input.commission);
  const receivable = parseAmount(input.processorReceivable);
  const payable = parseAmount(input.sellerPayable);

  if ([gross, processing, commission, receivable, payable]
      .some(v => v === null))
    return unavailable();

  if (gross === 0n ||
      gross !== processing + receivable ||
      receivable !== commission + payable)
    return unavailable();

  return Object.freeze({
    verified: false,
    accountingRecorded: true,
    paymentRecorded: true,
    ledgerPosted: true,
    currency: "RWF",
    orderId,
    grossPayment: gross.toString(),
    providerFeeAmount: processing.toString(),
    commissionRateBps: 300,
    storvexFee: commission.toString(),
    processorReceivable: receivable.toString(),
    netPayable: payable.toString(),
    settlementAmount: null,
    settlementStatus: "PENDING",
    settlementReconciled: false,
    financialReleaseAuthorized: false,
    payoutAuthorized: false,
    canRequestPayout: false,
    canApproveSettlement: false,
    message: "Payment recorded. Funds have not been released."
  });
}

module.exports = Object.freeze({
  recordedAccountingEnabled,
  formatRecordedAccounting,
  createSellerFinancialReadBoundary,
  formatVerifiedSellerFinancialEvidence,
  unavailable,
});
