'use strict';
// Internal review only. Never a release, payout or ledger-posting authorization.
const MAX = 9223372036854775807n;
function money(value) {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]*)$/.test(value)) throw Error('INVALID_MONEY');
  const n = BigInt(value);
  if (n > MAX) throw Error('MONEY_OVERFLOW');
  return n;
}
function id(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v); }
function hash(v) { return typeof v === 'string' && /^[0-9a-f]{64}$/.test(v); }
function unavailable(reason) {
  return Object.freeze({ eligible: false, reason, refundReconciled: false,
    settlementReconciled: false, providerFeesReconciled: false,
    authoritativeEvidenceVerified: false, releaseAuthorized: false });
}
function reconcile(input) {
  try {
    if (!input || !id(input.tenantId) || !id(input.transactionId) || !id(input.orderId)) return unavailable('INVALID_SCOPE');
    if (input.currency !== 'RWF' || input.countryCode !== 'RW') return unavailable('UNSUPPORTED_CURRENCY');
    const baseline = input.payment;
    if (!baseline || baseline.eligible !== true || baseline.authoritativeEvidenceVerified !== false ||
        baseline.currency !== 'RWF' || baseline.tenantId !== input.tenantId ||
        baseline.requestId !== input.orderId || ![300,500].includes(baseline.commissionRateBps) ||
        baseline.refundVerified !== false || baseline.settlementVerified !== false ||
        baseline.providerFeesReconciled !== false) return unavailable('PAYMENT_NOT_BASELINED');
    const gross = money(baseline.gross), commission = money(baseline.commission);
    const seller = money(baseline.sellerBeforeProviderFees);
    if (gross === 0n || gross !== commission + seller || seller > gross) return unavailable('BALANCE_MISMATCH');
    const refunds = input.refunds;
    if (!Array.isArray(refunds)) return unavailable('REFUND_EVIDENCE_UNAVAILABLE');
    // Even a provider's succeeded status in the application DB is not a
    // provider-requery custody receipt or a posted reversal journal.
    for (const r of refunds) {
      if (!r || r.tenantId !== input.tenantId || r.transactionId !== input.transactionId ||
          r.currency !== 'RWF' || !id(r.id)) return unavailable('REFUND_SCOPE_MISMATCH');
      if (money(r.amount) === 0n) return unavailable('REFUND_AMOUNT_INVALID');
    }
    if (refunds.length) return unavailable('REFUND_PROVIDER_AND_REVERSAL_UNVERIFIED');
    const items = input.settlementItems;
    if (!Array.isArray(items)) return unavailable('SETTLEMENT_EVIDENCE_UNAVAILABLE');
    const seen = new Set();
    let reserved = 0n;
    for (const item of items) {
      if (!item || item.tenantId !== input.tenantId || item.transactionId !== input.transactionId ||
          !id(item.id) || !id(item.settlementId) || seen.has(item.settlementId))
        return unavailable('SETTLEMENT_SCOPE_MISMATCH');
      seen.add(item.settlementId);
      const amount = money(item.amount);
      if (amount === 0n) return unavailable('SETTLEMENT_AMOUNT_INVALID');
      reserved += amount;
      if (reserved > seller) return unavailable('OVERSETTLEMENT');
      const s = item.settlement;
      if (!s || s.id !== item.settlementId || s.tenantId !== input.tenantId ||
          s.currency !== 'RWF' || money(s.amount) < amount)
        return unavailable('SETTLEMENT_PARENT_MISMATCH');
      if (s.status === 'COMPLETED') {
        const custody = item.transferCustody;
        if (!custody || custody.tenantId !== input.tenantId || custody.settlementId !== s.id ||
            custody.provider !== 'FLUTTERWAVE' || custody.providerStatus !== 'COMPLETED' ||
            custody.verificationMethod !== 'PROVIDER_REQUERY' || !hash(custody.payloadSha256) ||
            !custody.verifiedAt || custody.releaseAuthorized !== false ||
            custody.currency !== 'RWF' || money(custody.amount) !== money(s.amount) ||
            custody.providerTransferId !== s.providerTransferId)
          return unavailable('TRANSFER_CUSTODY_UNVERIFIED');
      } else if (!['DRAFT','PENDING','PROCESSING','FAILED','CANCELLED'].includes(s.status)) {
        return unavailable('UNKNOWN_SETTLEMENT_STATUS');
      }
    }
    // Provider-fee evidence has no approved, immutable provider-requery contract
    // in the reviewed database schema; zero cannot be inferred from absence.
    if (!input.providerFeeEvidence || input.providerFeeEvidence.independentlyVerified !== true)
      return unavailable('PROVIDER_FEES_NOT_ATTESTED');
    // Even a provided fee flag is insufficient: a provider fee needs a durable
    // custody record and an allocated, balanced fee ledger before release.
    return unavailable('PROVIDER_FEE_LEDGER_CONTRACT_NOT_APPROVED');
  } catch (_) { return unavailable('EVIDENCE_INVALID'); }
}
module.exports = { reconcile };
