"use strict";
/** Private TEST payment finalization. Only a trusted worker can invoke this.
 * Separately granted restricted transaction must write verified evidence and
 * post a balanced immutable ledger journal atomically. No HTTP export.
 */
const {exactSellerAllocation}=require('./marketplaceVerifiedFeeLedgerGate');
const ID=/^[A-Za-z0-9_-]{1,100}$/;
const MONEY=/^(0|[1-9][0-9]*)$/;
function fail(code='SVX_FINALIZATION_DENIED'){throw Object.assign(new Error(code),{code});}
function amount(s,zero=false){if(typeof s!=='string'||!MONEY.test(s)||(!zero&&s==='0')||BigInt(s)>9223372036854775807n)fail();return s;}
const evidenceKeys=['provider','providerTransactionId','reference','amount','currency','providerPaymentVerified','providerFeeVerified','providerFeeAmount','providerSettlementAmount','financialPostingAuthorized','payoutAuthorized','ledgerPosted'];
function same(a,b){return evidenceKeys.every(k=>a[k]===b[k]);}
function createPrivateTestPaymentFinalizer({enabled=false,env={},loadExpected,verifyProvider,runRestrictedTransaction}={}){
 if(enabled!==true||env.NODE_ENV!=='development'||env.STORVEX_MARKETPLACE_FLW_SANDBOX!=='true'||env.FLUTTERWAVE_LIVE_ENABLED==='true'||
 typeof loadExpected!=='function'||typeof verifyProvider!=='function'||typeof runRestrictedTransaction!=='function')fail('SVX_FINALIZER_DISABLED');
 return Object.freeze({async finalize({tenantId,attemptId}={}){
   if(!ID.test(tenantId||'')||!ID.test(attemptId||''))fail();
   const expected=await loadExpected({tenantId,attemptId});
   if(!expected||expected.tenantId!==tenantId||expected.attemptId!==attemptId||
      expected.source!=='RESTRICTED_POSTGRES_COMMITTED_CUSTODY'||
      !['PROCESSING','PAID'].includes(expected.intentStatus)||
      !['PENDING','VERIFIED'].includes(expected.attemptStatus)||expected.stockReserved!==true||expected.policyApproved!==true||
      expected.commissionRateBps!==300||expected.commissionBaseKind!=='ITEM_SUBTOTAL'||
      expected.approvedFeeBearer!=='SELLER'||expected.postingAuthorized!==false||
      expected.payoutAuthorized!==false||expected.currency!=='RWF'||
      !ID.test(expected.intentId||'')||!ID.test(expected.commissionPolicyId||'')||
      typeof expected.reference!=='string'||!/^[A-Za-z0-9_-]{12,100}$/.test(expected.reference))fail();
   amount(expected.amount);amount(expected.commissionBaseAmount,true);
   const verified=await verifyProvider({expected});
   if(!verified||verified.provider!=='FLUTTERWAVE'||verified.reference!==expected.reference||
      verified.amount!==expected.amount||verified.currency!=='RWF'||
      verified.providerPaymentVerified!==true||verified.providerFeeVerified!==true||
      verified.evidenceSource!=='FLUTTERWAVE_V3_AUTHENTICATED_GET'||
      (expected.transactionId!==undefined && String(expected.transactionId)!==verified.providerTransactionId)||
      verified.financialPostingAuthorized!==false||verified.payoutAuthorized!==false||verified.ledgerPosted!==false||
      !/^[1-9][0-9]{0,18}$/.test(verified.providerTransactionId||''))fail('SVX_PROVIDER_EVIDENCE_DENIED');

   // Only metadata returned by the trusted server-side
   // provider verifier may reach financial finalization.
   // A digest alone does not establish authentication.
   if(
      typeof verified.providerPayloadSha256!=='string'||
      !/^[0-9a-f]{64}$/.test(verified.providerPayloadSha256)||
      typeof verified.providerVerifiedAt!=='string'||
      !Number.isFinite(Date.parse(verified.providerVerifiedAt))||
      Date.parse(verified.providerVerifiedAt)>Date.now()+300000||
      Date.now()-Date.parse(verified.providerVerifiedAt)>86400000
   ) fail('SVX_AUTHENTICATED_PROVIDER_METADATA_REQUIRED');
   const allocation=exactSellerAllocation({gross:verified.amount,commissionBase:expected.commissionBaseAmount,
      commissionBps:expected.commissionRateBps,providerFee:verified.providerFeeAmount,
      settled:verified.providerSettlementAmount});
   const posted=await runRestrictedTransaction(async tx=>{
      // No halfway success: callback MUST run in one actual SQL transaction.
      if(!tx||tx.restrictedPostingRole!==true||typeof tx.finalizeVerifiedBuyerPayment!=='function')fail('SVX_RESTRICTED_TRANSACTION_REQUIRED');
      const current=await loadExpected({tenantId,attemptId,tx});
      const fields=['tenantId','attemptId','intentId','reference','amount','currency','commissionPolicyId','commissionRateBps','commissionBaseAmount','commissionBaseKind','approvedFeeBearer','intentStatus','attemptStatus','stockReserved','policyApproved'];
      if(!current||fields.some(k=>current[k]!==expected[k]))fail('SVX_CUSTODY_CHANGED');
      const result=await tx.finalizeVerifiedBuyerPayment(Object.freeze({tenantId,attemptId,intentId:expected.intentId,
       commissionPolicyId:expected.commissionPolicyId,commissionRateBps:expected.commissionRateBps,providerTransactionId:verified.providerTransactionId,
       reference:verified.reference,amount:verified.amount,currency:'RWF',providerFeeAmount:verified.providerFeeAmount,
       providerSettlementAmount:verified.providerSettlementAmount,commissionAmount:allocation.platformCommission,
       sellerPayable:allocation.sellerPayable,evidenceSource:verified.evidenceSource,
       providerPayloadSha256:verified.providerPayloadSha256,
       providerVerifiedAt:verified.providerVerifiedAt,
       financialReleaseAuthorized:false,payoutAuthorized:false}));
      if(!result||!['NEW','DUPLICATE'].includes(result.disposition)||
         result.evidencePersisted!==true||result.ledgerPosted!==true||result.journalBalanced!==true||
         result.paymentIntentStatus!=='PAID'||
         result.financialReleaseAuthorized!==false||result.payoutAuthorized!==false||
         !ID.test(result.ledgerEventId||''))fail('SVX_POSTING_RESULT_DENIED');
      return result;
   });
   if(!posted||posted.ledgerPosted!==true||posted.evidencePersisted!==true||
      posted.paymentIntentStatus!=='PAID')fail('SVX_COMMIT_UNVERIFIED');
   return Object.freeze({status:'VERIFIED_POSTED',disposition:posted.disposition,ledgerEventId:posted.ledgerEventId,
      paymentIntentStatus:'PAID',payoutAuthorized:false,financialReleaseAuthorized:false});
 }});
}
module.exports=Object.freeze({createPrivateTestPaymentFinalizer});
