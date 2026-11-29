'use strict';
/* STORVEX WEB-05. Internal, pure evidence admission + balanced-journal planner.
 * A caller must not treat this as proof of a Flutterwave response: the review
 * must originate from the isolated authenticated provider GET worker. The
 * module NEVER inserts custody, posts journal entries, or authorizes release.
 */
const MAX=(1n<<63n)-1n;
const IDENT=/^[A-Za-z0-9_-]{1,100}$/;
const SHA=/^[0-9a-f]{64}$/;
const PROVIDER_ID=/^[1-9][0-9]{0,18}$/;
const DATE=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
function stop(reason){const err=Error(`WEB05_ADJUSTMENT_${reason}`);err.code=err.message;throw err;}
function id(value){if(typeof value!=='string'||!IDENT.test(value))stop('INVALID_ID');return value;}
function amount(value,positive=false){if(typeof value!=='string'||!/^(0|[1-9]\d*)$/.test(value))stop('INVALID_AMOUNT');const n=BigInt(value);if(n>MAX||(positive&&n===0n))stop('INVALID_AMOUNT');return n;}
function date(value){if(typeof value!=='string'||!DATE.test(value)||!Number.isFinite(Date.parse(value)))stop('INVALID_DATE');return value;}
function checkedReview(kind, review, parent){
 if(!review||typeof review!=='object'||Array.isArray(review)||review.kind!==kind||review.source!=='AUTHENTICATED_PROVIDER_GET'||
 review.provider!=='FLUTTERWAVE'||review.tenantId!==parent.tenantId||review.recordId!==parent.recordId||
 review.currency!=='RWF'||review.financialReleaseAuthorized!==false||review.postingAuthorized!==false||
 review.providerResponseStored!==false||!SHA.test(review.providerResponseSha256)||
 !SHA.test(review.reviewDigestSha256)||!PROVIDER_ID.test(review.providerId)||
 !IDENT.test(review.reference)||review.reference!==parent.reference||
 review.providerId!==parent.providerId||review.amount!==parent.amount)stop('REVIEW_MISMATCH');
 date(review.verifiedAt);
 // Digest of the review is not a cryptographic signature. This catches
 // accidental mutation, NOT adversarial forgery. Trusted origin is enforced
 // solely at the isolated worker boundary.
 const crypto=require('node:crypto');
 const clone={...review};delete clone.reviewDigestSha256;
 const digest=crypto.createHash('sha256').update(JSON.stringify(clone)).digest('hex');
 if(digest!==review.reviewDigestSha256)stop('REVIEW_DIGEST_MISMATCH');
 return Object.freeze({provider:'FLUTTERWAVE',tenantId:parent.tenantId,recordId:parent.recordId,
  providerId:review.providerId,amount:review.amount,currency:'RWF',
  verificationMethod:'PROVIDER_REQUERY',payloadSha256:review.providerResponseSha256,
  verifiedAt:review.verifiedAt,releaseAuthorized:false,financialReleaseAuthorized:false});
}
function lines(rows){let debit=0n,credit=0n;const output=[];
 for(const [accountCode,side,value] of rows){const a=amount(value);if(a===0n)continue;
  if(!/^[A-Z][A-Z_]{2,80}$/.test(accountCode)||!['DEBIT','CREDIT'].includes(side))stop('INVALID_LINE');
  (side==='DEBIT'?(debit+=a):(credit+=a));
  if(debit>MAX||credit>MAX)stop('OVERFLOW');
  output.push(Object.freeze({accountCode,side,amount:a.toString()}));
 }
 if(output.length<2||debit!==credit||debit===0n)stop('UNBALANCED');
 return Object.freeze(output);
}
function scope(p){if(!p||typeof p!=='object')stop('MISSING_INPUT');id(p.tenantId);id(p.transactionId);id(p.requestId);id(p.recordId);
 if(p.countryCode!=='RW'||p.currency!=='RWF'||p.provider!=='FLUTTERWAVE')stop('UNSUPPORTED_SCOPE');
 if(p.releaseAuthorized!==false)stop('RELEASE_REQUESTED');
}
function baseline(p){scope(p);if(p.approvedPolicy!==true||p.policyId==null||!IDENT.test(p.policyId)||p.rateBps!==500||
 p.policySnapshotMatches!==true||p.paymentCustodyVerified!==true||p.paymentLedgerPosted!==true)stop('UNVERIFIED_PAYMENT_BASELINE');
 const gross=amount(p.gross,true),comm=amount(p.commission),seller=amount(p.seller);
 if(comm+seller!==gross||comm>gross)stop('BASELINE_IMBALANCE');
 const base=amount(p.commissionBase);
 if(base>gross||((base*500n+5000n)/10000n)!==comm)stop('COMMISSION_MISMATCH');
 return {gross,comm,seller};
}
function planFullRefund(p){const {gross,comm,seller}=baseline(p);
 if(p.refundAmount!==gross.toString()||p.refundStatus!=='SUCCEEDED'||p.refundCurrency!=='RWF'||
 p.refundTransactionId!==p.transactionId||p.refundTenantId!==p.tenantId||
 p.providerRefundId==null||!PROVIDER_ID.test(p.providerRefundId)||
 p.alreadyRefunded!==false||p.refundCustodyExists!==true||p.refundCustodyMatches!==true||
 p.refundJournalExists!==false||p.settlementExposure==='UNKNOWN'||
 p.settlementExposure!=='NONE'||p.providerFeeExposure!=='RECONCILED')stop('REFUND_NOT_POSTABLE');
 const journal=lines([
 ['SELLER_PAYABLE_PENDING','DEBIT',seller.toString()],
 ['PLATFORM_COMMISSION_PENDING','DEBIT',comm.toString()],
 ['PROCESSOR_RECEIVABLE','CREDIT',gross.toString()]]);
 return Object.freeze({kind:'FULL_REFUND_REVERSAL',tenantId:p.tenantId,transactionId:p.transactionId,
  refundId:id(p.recordId),currency:'RWF',gross:gross.toString(),journal,releaseAuthorized:false,postingAuthorized:false});
}
function planProviderFee(p){baseline(p);
 if(p.feeCustodyExists!==true||p.feeCustodyMatches!==true||p.feeJournalExists!==false||
 !['SELLER','PLATFORM'].includes(p.feeBearer)||p.settlementExposure!=='NONE')stop('FEE_NOT_POSTABLE');
 const fee=amount(p.feeAmount),seller=amount(p.seller);
 if(fee>seller&&p.feeBearer==='SELLER')stop('FEE_EXCEEDS_SELLER');
 if(fee===0n)return Object.freeze({kind:'ATTESTED_ZERO_PROVIDER_FEE',tenantId:p.tenantId,
 transactionId:p.transactionId,currency:'RWF',feeAmount:'0',journal:Object.freeze([]),releaseAuthorized:false,postingAuthorized:false});
 const debit=p.feeBearer==='SELLER'?'SELLER_PAYABLE_PENDING':'PLATFORM_COMMISSION_PENDING';
 if(p.feeBearer==='PLATFORM'&&fee>amount(p.commission))stop('FEE_EXCEEDS_PLATFORM');
 return Object.freeze({kind:'PROVIDER_FEE_JOURNAL',tenantId:p.tenantId,transactionId:p.transactionId,currency:'RWF',
 feeAmount:fee.toString(),feeBearer:p.feeBearer,journal:lines([[debit,'DEBIT',fee.toString()],['PROCESSOR_RECEIVABLE','CREDIT',fee.toString()]]),releaseAuthorized:false,postingAuthorized:false});
}
function planSettlement(p){baseline(p);
 if(p.settlementTenantId!==p.tenantId||p.settlementStatus!=='COMPLETED'||
 p.transferCustodyExists!==true||p.transferCustodyMatches!==true||p.settlementJournalExists!==false||
 p.providerFeeJournalReconciled!==true||p.refundJournalReconciled!==true||
 p.transferCurrency!=='RWF'||p.transferStatus!=='COMPLETED'||p.transferMethod!=='PROVIDER_REQUERY'||
 !SHA.test(p.transferPayloadSha256||'')||p.transferReleaseAuthorized!==false||
 !PROVIDER_ID.test(p.providerTransferId||''))stop('SETTLEMENT_NOT_POSTABLE');
 const transfer=amount(p.transferAmount,true),seller=amount(p.seller),fee=amount(p.sellerFeeAmount);
 const prior=amount(p.priorSettledAmount),refunded=amount(p.refundedSellerAmount);
 if(fee>seller||refunded>seller-fee||prior>seller-fee-refunded||transfer>seller-fee-refunded-prior)stop('OVERSETTLEMENT');
 return Object.freeze({kind:'SETTLEMENT_JOURNAL',tenantId:p.tenantId,transactionId:p.transactionId,
 settlementId:id(p.recordId),currency:'RWF',transferAmount:transfer.toString(),
 journal:lines([['SELLER_PAYABLE_PENDING','DEBIT',transfer.toString()],['PROCESSOR_RECEIVABLE','CREDIT',transfer.toString()]]),releaseAuthorized:false,postingAuthorized:false});
}
module.exports=Object.freeze({checkedReview,planFullRefund,planProviderFee,planSettlement});
