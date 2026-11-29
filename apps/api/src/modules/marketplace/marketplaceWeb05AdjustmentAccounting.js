"use strict";
/** WEB-05: internal, read-only accounting review. No provider evidence is created
 * here, no journal is posted, and this result NEVER authorizes finance release.
 * Inputs must be built by privileged, independently scoped DB readers, never HTTP.
 * Full-refund reversal planning only; partial refunds require approved proration policy.
 */
const MAX = 9223372036854775807n;
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const SHA = /^[0-9a-f]{64}$/;
function validId(x) { return typeof x === 'string' && ID.test(x); }
function amount(x) {
  if (typeof x !== 'string' || !/^(0|[1-9][0-9]*)$/.test(x)) throw Error('INVALID_AMOUNT');
  const v = BigInt(x);
  if (v > MAX) throw Error('AMOUNT_OVERFLOW');
  return v;
}
function block(reason) {
  return Object.freeze({ eligible:false, reason, refundReversalReady:false,
    providerFeesReconciled:false, settlementReconciled:false,
    authoritativeEvidenceVerified:false, releaseAuthorized:false });
}
function reviewFullRefund(input) {
  try {
    if (!input || !validId(input.tenantId) || !validId(input.orderId) ||
        !validId(input.transactionId)) return block('INVALID_SCOPE');
    const {tenantId,orderId,transactionId} = input;
    const payment=input.payment;
    if (!payment || payment.tenantId!==tenantId || payment.requestId!==orderId ||
        payment.transactionId!==transactionId || payment.currency!=='RWF' ||
        payment.provider!=='FLUTTERWAVE' || payment.status!=='POSTED' ||
        payment.custodyVerified!==true || payment.ledgerBalanced!==true ||
        payment.commissionPolicyApproved!==true || ![300,500].includes(payment.commissionRateBps))
      return block('PAYMENT_SOURCE_UNVERIFIED');
    const gross=amount(payment.gross),base=amount(payment.commissionBase);
    const fee=amount(payment.commission),seller=amount(payment.sellerBeforeProviderFees);
    if(gross===0n || base>gross || fee!== (base*BigInt(payment.commissionRateBps)+5000n)/10000n ||
      fee+seller!==gross) return block('PAYMENT_ALLOCATION_MISMATCH');
    if(!Array.isArray(input.refunds) || input.refunds.length!==1)
      return block('REFUND_CARDINALITY_UNSUPPORTED');
    const r=input.refunds[0];
    if(!r || !validId(r.id) || !validId(r.refundReference) ||
      r.tenantId!==tenantId || r.transactionId!==transactionId ||
      r.currency!=='RWF' || amount(r.amount)!==gross || r.status!=='SUCCEEDED' ||
      !validId(r.providerRefundId) || !r.completedAt)
      return block('FULL_REFUND_NOT_CONFIRMED');
    const custody=input.refundCustody;
    // Currently the supplied DB has no authoritative immutable refund custody
    // contract, so even a plausible object MUST NOT be used to attest reversal.
    // This explicit schema gate prevents synthetic/bare application statuses
    // from being mistaken for independent provider verification.
    if(!custody || custody.contractVersion!=='WEB05_REFUND_CUSTODY_V1_APPROVED' ||
      custody.installedByVerifiedMigration!==true || custody.tenantId!==tenantId ||
      custody.transactionId!==transactionId || custody.refundId!==r.id ||
      custody.providerRefundId!==r.providerRefundId ||
      custody.provider!=='FLUTTERWAVE' || custody.providerStatus!=='SUCCEEDED' ||
      custody.verificationMethod!=='PROVIDER_REQUERY' ||
      !SHA.test(custody.payloadSha256 || '') ||
      custody.currency!=='RWF' || amount(custody.amount)!==gross ||
      !custody.verifiedAt || custody.releaseAuthorized!==false)
      return block('REFUND_CUSTODY_CONTRACT_MISSING');
    // Defense in depth: source-level custody claims are not enough to install
    // an accounting journal. There is no DB-backed custody reader in this stage.
    return block('REFUND_DB_ATTESTATION_NOT_INSTALLED');
  } catch (_) { return block('INVALID_ADJUSTMENT_EVIDENCE'); }
}
function reviewProviderFees(input) {
  try {
    if(!input || !validId(input.tenantId) || !validId(input.transactionId) ||
      !Array.isArray(input.feeRecords)) return block('PROVIDER_FEE_SCOPE_UNKNOWN');
    if(input.feeRecords.length===0) return block('PROVIDER_FEE_ZERO_UNATTESTED');
    let total=0n;
    const seen=new Set();
    for(const r of input.feeRecords){
      if(!r || !validId(r.id) || seen.has(r.id) ||
        r.tenantId!==input.tenantId || r.transactionId!==input.transactionId ||
        r.currency!=='RWF' || r.provider!=='FLUTTERWAVE')
        return block('PROVIDER_FEE_SCOPE_MISMATCH');
      seen.add(r.id);
      total+=amount(r.amount);
      if(total>MAX) return block('PROVIDER_FEE_OVERFLOW');
    }
    // No immutable fee custody plus balanced ledger contract in provided schema.
    return block('PROVIDER_FEE_CUSTODY_AND_LEDGER_MISSING');
  } catch (_) {return block('INVALID_PROVIDER_FEE_EVIDENCE');}
}
function reviewSettlements(input) {
  try {
    if(!input || !validId(input.tenantId) || !validId(input.transactionId) ||
      !Array.isArray(input.items)) return block('SETTLEMENT_SCOPE_UNKNOWN');
    const cap=amount(input.sellerBeforeProviderFees);
    let total=0n;
    const seen=new Set();
    for(const item of input.items) {
      if(!item || !validId(item.id) || !validId(item.settlementId) ||
        seen.has(item.settlementId) || item.tenantId!==input.tenantId ||
        item.transactionId!==input.transactionId || item.currency!=='RWF')
        return block('SETTLEMENT_SCOPE_MISMATCH');
      seen.add(item.settlementId);
      const n=amount(item.amount);
      if(n===0n) return block('ZERO_SETTLEMENT');
      total+=n;
      if(total>cap) return block('OVER_SETTLEMENT');
      const s=item.settlement;
      if(!s || s.id!==item.settlementId || s.tenantId!==input.tenantId ||
        s.currency!=='RWF' || amount(s.amount)<n) return block('SETTLEMENT_PARENT_MISMATCH');
      if(s.status==='COMPLETED') {
        const c=item.transferCustody;
        if(!c || c.tenantId!==input.tenantId || c.settlementId!==s.id ||
          c.provider!=='FLUTTERWAVE' || c.providerStatus!=='COMPLETED' ||
          c.verificationMethod!=='PROVIDER_REQUERY' ||
          !SHA.test(c.payloadSha256||'') || c.releaseAuthorized!==false ||
          c.providerTransferId!==s.providerTransferId ||
          c.currency!=='RWF' || amount(c.amount)!==amount(s.amount))
          return block('TRANSFER_CUSTODY_UNVERIFIED');
      } else if(!['DRAFT','PENDING','PROCESSING','FAILED','CANCELLED'].includes(s.status)) {
        return block('UNKNOWN_SETTLEMENT_STATUS');
      }
    }
    // No settlement journal offsets or provider fees can be attested here.
    return block('SETTLEMENT_LEDGER_RECONCILIATION_MISSING');
  } catch (_) { return block('INVALID_SETTLEMENT_EVIDENCE'); }
}
module.exports=Object.freeze({reviewFullRefund,reviewProviderFees,reviewSettlements});
