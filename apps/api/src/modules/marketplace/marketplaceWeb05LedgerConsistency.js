"use strict";
/* WEB-05: exact, read-only BE-08 posting consistency gate.
 * Inputs MUST come from a trusted server-side database read, never a browser.
 * This is NOT a provider attestation, release authorization, or payout API.
 * Never returns a financial amount; only a review eligibility boolean.
 */
const MAX = 9223372036854775807n;
const MAX_BPS = 10000;
const DIGITS = /^(0|[1-9][0-9]*)$/;
function exact(x, positive=false) {
  if (typeof x !== "string" || !DIGITS.test(x)) return null;
  try { const n=BigInt(x); return n<=MAX && (!positive || n>0n) ? n : null; }
  catch { return null; }
}
function denied(reason) { return Object.freeze({ eligibleForProvenanceReview:false, reason, authoritativeEvidenceVerified:false, canRequestPayout:false, canApproveSettlement:false }); }
function verifyBe08PostingConsistency({intent, transaction, ledger, entries}={}) {
  if (!intent || !transaction || !ledger || !Array.isArray(entries)) return denied("INCOMPLETE");
  const tenant=intent.tenantId, request=intent.requestId;
  if (typeof tenant!=="string" || !/^[A-Za-z0-9_-]{1,100}$/.test(tenant) ||
      typeof request!=="string" || !/^[A-Za-z0-9_-]{1,128}$/.test(request) ||
      ![transaction.tenantId,ledger.tenantId].every(v=>v===tenant) ||
      ledger.requestId!==request || transaction.intentId!==intent.id ||
      ledger.verifiedTransactionId!==transaction.id ||
      typeof ledger.id!=="string" || !ledger.id ||
      typeof transaction.id!=="string" || !transaction.id) return denied("SCOPE_MISMATCH");
  if (intent.currency!=="RWF" || transaction.currency!=="RWF" || ledger.currency!=="RWF" ||
      intent.countryCode!=="RW" || ledger.countryCode!=="RW" ||
      transaction.provider!=="FLUTTERWAVE") return denied("UNSUPPORTED_CURRENCY_OR_PROVIDER");
  if (ledger.status!=="POSTED" || !ledger.postedAt ||
      ledger.eventType!=="PLATFORM_PAYMENT_ALLOCATION" ||
      !transaction.verifiedAt || !transaction.providerTransactionId ||
      !["PROCESSING","POSTED","PAID"].includes(intent.status)) return denied("SOURCE_NOT_FINAL");
  const gross=exact(intent.amount,true), txAmount=exact(transaction.amount,true), base=exact(intent.commissionBaseAmount),
        bps=intent.commissionRateBps;
  if (gross===null || txAmount!==gross || base===null || base>gross ||
      !Number.isInteger(bps) || bps<0 || bps>MAX_BPS ||
      !["GROSS","ITEM_SUBTOTAL"].includes(intent.commissionBaseKind) ||
      (intent.commissionBaseKind==="GROSS" && base!==gross) ||
      !intent.commissionPolicyId || !intent.commissionApprovedAt) return denied("COMMISSION_POLICY_INVALID");
  // BE-08 uses round-half-up to the nearest currency unit.
  const fee=(base*BigInt(bps)+5000n)/10000n;
  const payable=gross-fee;
  const expectedSnapshot={policyId:intent.commissionPolicyId,
    baseAmount:base.toString(),rateBps:bps,baseKind:intent.commissionBaseKind,
    approvedAt:intent.commissionApprovedAt};
  // Expected approval timestamp MUST already be canonicalized by the trusted DB reader
  // using YYYY-MM-DDTHH:mm:ss.SSS, exactly as BE-08 SQL does.
  const commissionSnapshot = transaction.commissionSnapshot;
  const sourceSnapshot = ledger.sourceSnapshot;
  if (!commissionSnapshot || !sourceSnapshot ||
      typeof commissionSnapshot !== "object" || Array.isArray(commissionSnapshot) ||
      typeof sourceSnapshot !== "object" || Array.isArray(sourceSnapshot) ||
      Object.keys(commissionSnapshot).length !== 5 ||
      Object.entries(expectedSnapshot).some(([k,v]) => commissionSnapshot[k] !== v) ||
      Object.entries(expectedSnapshot).some(([k,v]) => sourceSnapshot[k] !== v))
    return denied("SNAPSHOT_MISMATCH");
  const hasProviderFee = Object.prototype.hasOwnProperty.call(sourceSnapshot, "providerFeeAmount");
  let providerFee = 0n;
  if (hasProviderFee) {
    // New M3 seller-borne processing fee. Historical journals without this
    // evidence continue through the original gross-allocation review only.
    providerFee = exact(sourceSnapshot.providerFeeAmount);
    const settlement = exact(sourceSnapshot.providerSettlementAmount);
    if (providerFee === null || settlement === null || providerFee > gross ||
        settlement + providerFee !== gross || sourceSnapshot.feeBearer !== "SELLER" ||
        typeof sourceSnapshot.providerTransactionId !== "string" ||
        sourceSnapshot.providerTransactionId !== transaction.providerTransactionId ||
        typeof sourceSnapshot.feePolicyId !== "string" || !sourceSnapshot.feePolicyId ||
        Object.keys(sourceSnapshot).length !== 10)
      return denied("PROVIDER_FEE_EVIDENCE_MISMATCH");
  } else if (Object.keys(sourceSnapshot).length !== 5) {
    return denied("SNAPSHOT_MISMATCH");
  }
  if (entries.length<2 || entries.length>3) return denied("JOURNAL_SHAPE");
  const amounts=new Map();
  for (const row of entries) {
    const amount=exact(row?.amount,true);
    if (!row || row.tenantId!==tenant || row.eventId!==ledger.id ||
        amount===null || !["DEBIT","CREDIT"].includes(row.side) ||
        !["PROCESSOR_RECEIVABLE","SELLER_PAYABLE_PENDING","PLATFORM_COMMISSION_PENDING"].includes(row.accountCode) ||
        amounts.has(row.accountCode)) return denied("JOURNAL_SHAPE");
    amounts.set(row.accountCode,{side:row.side,amount});
  }
  const receivable=amounts.get("PROCESSOR_RECEIVABLE");
  const seller=amounts.get("SELLER_PAYABLE_PENDING");
  const commission=amounts.get("PLATFORM_COMMISSION_PENDING");
  const expectedSeller = payable - providerFee;
  const expectedReceivable = gross - providerFee;
  if (expectedSeller < 0n || !receivable || receivable.side!=="DEBIT" ||
      receivable.amount!==expectedReceivable ||
      (expectedSeller>0n ? (!seller || seller.side!=="CREDIT" || seller.amount!==expectedSeller) : !!seller) ||
      (fee>0n ? (!commission || commission.side!=="CREDIT" || commission.amount!==fee) : !!commission) ||
      (seller?.amount??0n)+(commission?.amount??0n)!==expectedReceivable)
    return denied("JOURNAL_ALLOCATION_MISMATCH");
  // This still cannot prove provider requery/signature, transfer, refund, reversal,
  // registry trust, policy approval authenticity or immutable source custody.
  return Object.freeze({eligibleForProvenanceReview:true,reason:"LEDGER_CONSISTENT_PROVENANCE_NOT_ATTESTED",
    authoritativeEvidenceVerified:false,canRequestPayout:false,canApproveSettlement:false});
}
module.exports=Object.freeze({verifyBe08PostingConsistency});
