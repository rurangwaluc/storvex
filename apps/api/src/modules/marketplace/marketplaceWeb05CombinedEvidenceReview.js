"use strict";
/* WEB-05: Cross-check both read-only consistency gates before provenance review.
 * Does NOT verify provider custody, approve a commission policy, guarantee
 * ledger immutability, reconcile provider transfers, or release amounts.
 * Inputs must be a single trusted server-side read snapshot, never the browser.
 */
const { verifyBe08PostingConsistency } = require('./marketplaceWeb05LedgerConsistency');
const { verifyPaymentReconciliationConsistency } = require('./marketplaceWeb05PaymentReconciliation');
const DENIED = Object.freeze({ eligibleForProvenanceReview: false,
  authoritativeEvidenceVerified: false, providerRequeryVerified: false,
  canDisplayMoney: false, canRequestPayout: false, canApproveSettlement: false });
function deny(reason) { return Object.freeze({...DENIED,reason}); }
function reviewWeb05CombinedEvidence(input) {
  try {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return deny('MISSING_INPUT');
    const { intent, attempt, transaction, ledger, entries, reconciliations, refunds } = input;
    if (!intent || !attempt || !transaction || !ledger) return deny('MISSING_INPUT');
    // Force a single exact identity from both gate paths. Neither gate may
    // be fed independent rows that coincidentally validate in isolation.
    if (typeof intent.id !== 'string' || !intent.id ||
        typeof intent.tenantId !== 'string' || !intent.tenantId ||
        typeof intent.requestId !== 'string' || !intent.requestId ||
        typeof transaction.id !== 'string' || !transaction.id ||
        attempt.tenantId !== intent.tenantId ||
        attempt.intentId !== intent.id || transaction.tenantId !== intent.tenantId ||
        transaction.intentId !== intent.id || transaction.attemptId !== attempt.id ||
        ledger.tenantId !== intent.tenantId || ledger.requestId !== intent.requestId ||
        ledger.verifiedTransactionId !== transaction.id ||
        attempt.providerTransactionId !== transaction.providerTransactionId ||
        attempt.currency !== intent.currency || transaction.currency !== intent.currency ||
        ledger.currency !== intent.currency ||
        attempt.amount !== intent.amount || transaction.amount !== intent.amount)
      return deny('CROSS_GATE_IDENTITY_MISMATCH');
    const payment = verifyPaymentReconciliationConsistency({intent, attempt, transaction, reconciliations, refunds});
    if (payment?.eligibleForProvenanceReview !== true ||
        payment?.authoritativeEvidenceVerified !== false ||
        payment?.canDisplayMoney !== false) return deny('PAYMENT_RECONCILIATION_NOT_ELIGIBLE');
    const posting = verifyBe08PostingConsistency({intent, transaction, ledger, entries});
    if (posting?.eligibleForProvenanceReview !== true ||
        posting?.authoritativeEvidenceVerified !== false ||
        posting?.canRequestPayout !== false) return deny('LEDGER_NOT_ELIGIBLE');
    // Both inputs match, but no amount or verified flag may escape this gate.
    return Object.freeze({...DENIED,eligibleForProvenanceReview:true,
      reason:'CONSISTENT_REVIEW_ONLY_INDEPENDENT_PROVENANCE_MISSING'});
  } catch { return deny('INCOMPLETE_OR_INVALID'); }
}
module.exports = Object.freeze({reviewWeb05CombinedEvidence});
