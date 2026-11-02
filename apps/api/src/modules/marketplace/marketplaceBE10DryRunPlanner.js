'use strict';
// BE-10 dry-run decision boundary. Never grants payout, approval, or provider authority.
const MAX = 9223372036854775807n;
function deny(code){ const e=new Error(code);e.code=code;throw e; }
function id(v){if(typeof v!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(v))deny('BE10_INVALID_ID');return v;}
function amt(v,zero=false){if(typeof v!=='string'||!/^(0|[1-9][0-9]*)$/.test(v))deny('BE10_INVALID_MONEY');let n=BigInt(v);if(n>MAX||(!zero&&n===0n))deny('BE10_INVALID_MONEY');return n;}
function flag(v){ if(v!==true&&v!==false)deny('BE10_EVIDENCE_MISSING');return v; }
function plan(input={}){
 const {tenantId,settlementReference,idempotencyKey,countryCode,currency,items,kyc,controls,ledger,provider}=input;
 id(tenantId);id(settlementReference);id(idempotencyKey);
 if(countryCode!=='RW'||currency!=='RWF')deny('BE10_MARKET_DISABLED');
 if(!Array.isArray(items)||items.length===0||items.length>200)deny('BE10_ITEMS_INVALID');
 if(!kyc||!controls||!ledger||!provider)deny('BE10_EVIDENCE_MISSING');
 const checks = [
  ['SELLER_KYC',kyc.verified],['SELLER_ACTIVE',kyc.sellerActive],['PAYOUT_DESTINATION_VERIFIED',kyc.destinationVerified],
  ['LEDGER_RECONCILED',ledger.reconciled],['LEDGER_POSTED',ledger.posted],
  ['PROVIDER_ELIGIBLE',provider.eligible],['PAYOUT_METHOD_APPROVED',provider.methodApproved],
  ['MANUAL_REVIEW_CLEARED',controls.manualReviewCleared],['NO_SETTLEMENT_HOLD',controls.noHold],
  ['NO_OPEN_DISPUTE',controls.noDispute],['NO_UNRESOLVED_REFUND',controls.noRefundConflict]
 ];
 for(const [,value] of checks)flag(value);
 const seen = new Set();let sum=0n;
 const normalized=items.map(x=>{
  if(!x||x.tenantId!==tenantId)deny('BE10_TENANT_DENIED');
  id(x.transactionId);if(seen.has(x.transactionId))deny('BE10_DUPLICATE_TRANSACTION');seen.add(x.transactionId);
  const payable=amt(x.authoritativeSellerPayable,true),reserved=amt(x.reservedSettlements,true),requested=amt(x.proposedAmount);
  if(reserved>payable||requested>payable-reserved)deny('BE10_EXCEEDS_SELLER_PAYABLE');
  if(x.currency!=='RWF')deny('BE10_CURRENCY_MISMATCH');
  sum+=requested;if(sum>MAX)deny('BE10_AMOUNT_OVERFLOW');
  return Object.freeze({transactionId:x.transactionId,proposedAmount:requested.toString()});
 });
 const blockers=checks.filter(([,value])=>!value).map(([name])=>name);
 return Object.freeze({tenantId,settlementReference,idempotencyKey,currency,total:sum.toString(),items:Object.freeze(normalized),
  status:blockers.length?'MANUAL_INTERVENTION_REQUIRED':'DRY_RUN_ELIGIBLE',blockers:Object.freeze(blockers),
  dryRunOnly:true,manualApprovalRequired:true,settlementApprovalAuthorized:false,payoutAuthorized:false,providerTransferAuthorized:false,
  requiresProtectedDbRevalidation:true,requiresAtomicReservation:true,requiresIdempotentPosting:true});
}
module.exports=Object.freeze({plan});
