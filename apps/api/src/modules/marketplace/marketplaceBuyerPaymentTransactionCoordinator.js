'use strict';
// Deliberately unmounted. Transaction adapter must be a reviewed restricted DB implementation.
// This module creates no checkout, payment, commission, ledger or settlement on its own.
const { assertBuyerPaymentInitiation } = require('./marketplaceBuyerPaymentInitiationGuard');
const ID=/^[A-Za-z0-9_-]{12,160}$/;
const MONEY=/^[1-9][0-9]{0,18}$/;
const MAX=9223372036854775807n;
function deny(code='BUYER_PAYMENT_TRANSACTION_DENIED') { const e=new Error(code);e.code=code;throw e; }
function amount(v){if(typeof v!=='string'||!MONEY.test(v)||BigInt(v)>MAX)deny();return BigInt(v);}
function readOnlyResult(e){return Object.freeze({status:'REVIEW_ONLY',buyerId:e.buyerId,tenantId:e.tenantId,orderId:e.orderId,currency:e.currency,amount:e.amount,checkoutUrl:null,checkoutAuthorized:false,verified:false,postingAuthorized:false,releaseAuthorized:false});}
/**
 * Read-only gate and eligibility review using an explicitly restricted read transaction.
 * All authoritative rows MUST be loaded and locked by the supplied transaction adapter;
 * never use a browser-provided amount, commission, customer or tenant.
 * The adapter here is NOT a database authority; protected SQL review is still required.
 */
async function reviewBuyerPayment({withRestrictedTransaction,loadLockedEvidence,buyerSessionToken,orderId}={}){
 if(typeof withRestrictedTransaction!=='function'||typeof loadLockedEvidence!=='function'||typeof buyerSessionToken!=='string'||!buyerSessionToken||!ID.test(orderId||''))deny();
 return withRestrictedTransaction(async tx=>{
   if(!tx || tx.restrictedBuyerPaymentTransaction!==true) deny();
   const input=await loadLockedEvidence({tx,buyerSessionToken,orderId});
   if(!input || input.order?.id!==orderId) deny();
   const eligibility=assertBuyerPaymentInitiation(input);
   if(eligibility.checkoutAuthorized!==false||eligibility.postingAuthorized!==false)deny();
   return readOnlyResult(eligibility);
 });
}
/**
 * Independently verified provider evidence is not financial posting permission.
 * This is a shape and arithmetic reconciliation only. No SQL, no release, no transfers.
 * The restricted database ledger must separately validate immutable transaction evidence,
 * policy version, duplicate keys, refunds, and balanced journal atomically.
 */
function inspectVerifiedPaymentForLedger({expected,provider,policy}={}){
 if(!expected||expected.financialOperationsEnabled!==false||expected.providerCheckoutAuthorized!==false||
    expected.tenantId!==provider?.tenantId||expected.orderId!==provider?.orderId||
    expected.reference!==provider?.reference||!ID.test(expected.reference||'')||
    expected.currency!==provider?.currency||expected.amount!==provider?.amount||
    provider.independentlyVerified!==true||provider.status!=='successful'||
    provider.provider!=='FLUTTERWAVE'||provider.verifiedTransactionId==null||
    policy?.approved!==true||policy.tenantId!==expected.tenantId||
    ![300,500].includes(policy.rateBps)||policy.snapshotMatches!==true||policy.sellerBearsProviderFee!==true)deny();
 const gross=amount(expected.amount),base=amount(policy.commissionBase);
 if(base>gross)deny();
 // Only exact integral commissions are accepted at this review boundary.
 if(policy.rateBps===500 && (base*500n)%10000n!==0n)deny();
 const commission=(base*BigInt(policy.rateBps)+5000n)/10000n;
 if(policy.approvedCommission!==commission.toString())deny();
 return Object.freeze({status:'VERIFIED_FOR_RESTRICTED_LEDGER_REVIEW',tenantId:expected.tenantId,
   orderId:expected.orderId,providerTransactionId:String(provider.verifiedTransactionId),
   currency:expected.currency,gross:gross.toString(),commission:commission.toString(),
   sellerBeforeProviderFee:(gross-commission).toString(),providerFee:null,
   checkoutAuthorized:false,postingAuthorized:false,releaseAuthorized:false});
}
module.exports=Object.freeze({reviewBuyerPayment,inspectVerifiedPaymentForLedger});
