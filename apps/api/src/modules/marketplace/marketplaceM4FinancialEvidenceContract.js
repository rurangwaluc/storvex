"use strict";
/* M4 internal read-only evidence validator. No authorization, DB access, or
 * permission to release amounts. Input MUST originate from a restricted,
 * tenant-verified SQL reader, never from a browser or a preview.
 */
const INT = /^(0|[1-9][0-9]*)$/;
const MAX = 9223372036854775807n;
const REJECTED = Object.freeze({
  acceptedForInternalReview: false,
  authoritativeEvidenceVerified: false,
  canDisplayMoney: false,
  canRequestPayout: false,
  canApproveSettlement: false,
});
function money(x) {
  if (typeof x !== "string" || !INT.test(x)) return null;
  const n = BigInt(x);
  return n <= MAX ? n : null;
}
function validateM4FinancialEvidence(e, expectedTenantId, expectedRequestId) {
  if (!e || typeof e !== "object" || Array.isArray(e) ||
      typeof expectedTenantId !== "string" || !expectedTenantId ||
      typeof expectedRequestId !== "string" || !expectedRequestId ||
      e.source !== "RESTRICTED_POSTGRES_VERIFIED_LEDGER_READ" ||
      e.tenantId !== expectedTenantId || e.requestId !== expectedRequestId ||
      e.currency !== "RWF" || e.countryCode !== "RW" ||
      e.paymentVerified !== true || e.providerPaymentVerified !== true ||
      e.providerFeeVerified !== true || e.feeBearer !== "SELLER" ||
      e.commissionPolicyApproved !== true || e.commissionRateBps !== 300 ||
      e.commissionBaseKind !== "ITEM_SUBTOTAL" ||
      e.ledgerPosted !== true || e.ledgerBalanced !== true ||
      e.tenantIsolationVerified !== true || e.noDuplicatePostingVerified !== true ||
      e.refundDisputeReconciled !== true || e.settlementReconciled !== true ||
      e.accountRegistryVerified !== true ||
      e.financialReleaseAuthorized !== false || e.payoutAuthorized !== false) {
    return REJECTED;
  }
  const gross = money(e.grossAmount);
  const base = money(e.commissionBaseAmount);
  const commission = money(e.platformCommissionAmount);
  const providerFee = money(e.providerFeeAmount);
  const seller = money(e.sellerEntitlementAmount);
  const providerSettlement = money(e.providerSettlementAmount);
  if ([gross,base,commission,providerFee,seller,providerSettlement].some(v=>v===null) ||
      gross === 0n || base > gross || providerFee > gross ||
      commission !== (base * 300n + 5000n) / 10000n ||
      providerSettlement + providerFee !== gross ||
      seller + commission + providerFee !== gross) return REJECTED;
  // Important: this result deliberately contains NO monetary values, and does
  // not authorize the WEB-05 public financial endpoint to release any amounts.
  return Object.freeze({
    acceptedForInternalReview: true,
    authoritativeEvidenceVerified: false,
    canDisplayMoney: false,
    canRequestPayout: false,
    canApproveSettlement: false,
  });
}
module.exports = Object.freeze({ validateM4FinancialEvidence });
