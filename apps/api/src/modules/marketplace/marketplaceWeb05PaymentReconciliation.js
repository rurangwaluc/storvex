"use strict";
/* WEB-05: pure payment/reconciliation consistency gate.
 * Trusted DB rows only. This cannot attest to provider GET responses,
 * webhook signatures, custody, immutable audit, refund finality, or payout.
 * Never return amounts or authorize display of seller financial figures.
 */
const MAX=9223372036854775807n;
const DIGITS=/^[1-9][0-9]*$/;
function money(value){if(typeof value!=="string"||!DIGITS.test(value))return null;try{let v=BigInt(value);return v<=MAX?v:null;}catch{return null;}}
function reject(reason){return Object.freeze({eligibleForProvenanceReview:false,reason,authoritativeEvidenceVerified:false,providerRequeryVerified:false,canDisplayMoney:false,canRequestPayout:false});}
function verifyPaymentReconciliationConsistency({intent,attempt,transaction,reconciliations,refunds}={}){
  if(!intent||!attempt||!transaction||!Array.isArray(reconciliations)||!Array.isArray(refunds))return reject('MISSING_RECORDS');
  const tenant=intent.tenantId, currency=intent.currency, gross=money(intent.amount);
  if(!/^[A-Za-z0-9_-]{1,100}$/.test(tenant||'')||!/^[A-Za-z0-9_-]{1,128}$/.test(intent.requestId||'')||
     !intent.id||!attempt.id||!transaction.id||!attempt.checkoutReference||
     attempt.tenantId!==tenant||transaction.tenantId!==tenant||attempt.intentId!==intent.id||transaction.intentId!==intent.id||
     transaction.attemptId!==attempt.id)return reject('SCOPE_MISMATCH');
  if(intent.countryCode!=='RW'||currency!=='RWF'||attempt.currency!==currency||transaction.currency!==currency||
     attempt.provider!=='FLUTTERWAVE'||transaction.provider!=='FLUTTERWAVE')return reject('UNSUPPORTED_MARKET');
  if(gross===null||money(attempt.amount)!==gross||money(transaction.amount)!==gross)return reject('AMOUNT_MISMATCH');
  if(intent.status!=='PAID'||attempt.status!=='VERIFIED'||!attempt.verifiedAt||!transaction.verifiedAt||
     typeof transaction.providerTransactionId!=='string'||!/^[0-9]+$/.test(transaction.providerTransactionId)||
     attempt.providerTransactionId!==transaction.providerTransactionId)return reject('PAYMENT_NOT_FINAL');
  if(refunds.some(row=>row?.tenantId!==tenant||row?.transactionId!==transaction.id))return reject('REFUND_SCOPE_MISMATCH');
  if(refunds.length!==0)return reject('REFUND_REVIEW_REQUIRED'); // any refund request blocks unqualified earnings
  if(reconciliations.length!==1)return reject('RECONCILIATION_NOT_UNIQUE');
  const row=reconciliations[0];
  if(!row||row.tenantId!==tenant||row.provider!=='FLUTTERWAVE'||row.currency!==currency||
     row.reference!==transaction.providerTransactionId||row.status!=='MATCHED'||
     money(row.expectedAmount)!==gross||money(row.verifiedAmount)!==gross||
     !row.evidence||typeof row.evidence!=='object'||Array.isArray(row.evidence))return reject('RECONCILIATION_MISMATCH');
  // Neither the status nor the evidence JSON proves it was independently
  // produced by a trusted provider-verification worker. No amounts escape.
  return Object.freeze({eligibleForProvenanceReview:true,reason:'RECORDS_CONSISTENT_PROVIDER_CUSTODY_NOT_ATTESTED',authoritativeEvidenceVerified:false,providerRequeryVerified:false,canDisplayMoney:false,canRequestPayout:false});
}
module.exports=Object.freeze({verifyPaymentReconciliationConsistency});
