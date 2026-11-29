'use strict';
/** Private TEST-only verification and custody admission.
 * Not mounted to HTTP, not a queue, and never confers posting authority.
 * A separately accepted restricted PostgreSQL writer must be supplied.
 */
const {readVerifiedTestCharge} = require('./marketplaceBuyerFlutterwaveTestVerifiedRead');
const ID = /^[A-Za-z0-9_-]{1,100}$/;
function deny() { const e=new Error('SVX_BUYER_VERIFIED_CUSTODY_DENIED'); e.code=e.message; throw e; }
function exactExpected(v, tenantId, attemptId) {
  if (!v || typeof v!=='object' || v.source!=='RESTRICTED_POSTGRES_COMMITTED_CUSTODY' ||
    v.tenantId!==tenantId || v.attemptId!==attemptId ||
    v.provider!=='FLUTTERWAVE' || v.currency!=='RWF' ||
    v.countryCode!=='RW' || v.intentStatus!=='PROCESSING' ||
    v.attemptStatus!=='PENDING' || v.stockReserved!==true ||
    v.policyApproved!==true || v.commissionRateBps!==300 ||
    v.commissionBaseKind!=='ITEM_SUBTOTAL' ||
    v.approvedFeeBearer!=='SELLER' || v.postingAuthorized!==false ||
    v.payoutAuthorized!==false || v.providerFeeVerified!==false ||
    typeof v.reference!=='string' || !/^[A-Za-z0-9_-]{12,100}$/.test(v.reference) ||
    !/^[1-9][0-9]{0,18}$/.test(String(v.transactionId||'')) ||
    !/^[1-9][0-9]*$/.test(String(v.amount||''))) deny();
  return v;
}
const fields=['tenantId','attemptId','intentId','reference','transactionId','amount','currency',
  'commissionPolicyId','commissionRateBps','commissionBaseAmount','commissionBaseKind',
  'approvedFeeBearer','intentStatus','attemptStatus'];
function fingerprint(e){return JSON.stringify(fields.map(k=>e[k]??null));}
function createBuyerVerifiedTestCustodyBridge({enabled=false,loadExpected,runRestrictedTransaction,
  env={},fetchImpl,verify=readVerifiedTestCharge}={}){
  if(enabled!==true||env.NODE_ENV!=='development'||env.STORVEX_MARKETPLACE_FLW_SANDBOX!=='true'||
    env.FLUTTERWAVE_LIVE_ENABLED==='true'||typeof loadExpected!=='function'||
    typeof runRestrictedTransaction!=='function'||typeof verify!=='function')deny();
  return Object.freeze({
    async verifyAndStage({tenantId,attemptId}={}){
      if(!ID.test(tenantId||'')||!ID.test(attemptId||''))deny();
      // Only identifiers are accepted. DB provides all financial expectations.
      const expected=exactExpected(await loadExpected({tenantId,attemptId}),tenantId,attemptId);
      const evidence=await verify({expected,env,fetchImpl});
      if(!evidence || evidence.provider!=='FLUTTERWAVE' || evidence.reference!==expected.reference ||
        evidence.providerTransactionId!==String(expected.transactionId) ||
        evidence.amount!==String(expected.amount) || evidence.currency!=='RWF' ||
        evidence.providerPaymentVerified!==true ||
        evidence.financialPostingAuthorized!==false || evidence.payoutAuthorized!==false ||
        evidence.ledgerPosted!==false)deny();
      // Never call the poster when the fee is missing or fractional. Custody may
      // quarantine the payment for reconciliation without classifying it paid.
      const result=await runRestrictedTransaction(async tx=>{
        if(!tx || typeof tx.stageVerifiedBuyerEvidence!=='function')deny();
        const current=exactExpected(await loadExpected({tenantId,attemptId,tx}),tenantId,attemptId);
        if(fingerprint(current)!==fingerprint(expected))deny();
        const outcome=await tx.stageVerifiedBuyerEvidence(Object.freeze({
          tenantId,attemptId,providerTransactionId:evidence.providerTransactionId,
          reference:evidence.reference,amount:evidence.amount,currency:'RWF',
          providerPaymentVerified:true,providerFeeVerified:evidence.providerFeeVerified===true,
          providerFeeAmount:evidence.providerFeeVerified===true?evidence.providerFeeAmount:null,
          providerSettlementAmount:evidence.providerFeeVerified===true?evidence.providerSettlementAmount:null,
          feeBearer:'SELLER',commissionPolicyId:expected.commissionPolicyId,
          financialPostingAuthorized:false,payoutAuthorized:false
        }));
        if(!outcome||!['NEW','DUPLICATE'].includes(outcome.disposition)||
          outcome.financialPostingAuthorized!==false||outcome.payoutAuthorized!==false||
          outcome.custodyCommitted!==true)deny();
        return outcome;
      });
      return Object.freeze({custodyCommitted:true,disposition:result.disposition,
        providerPaymentVerified:true,providerFeeReconciled:evidence.providerFeeVerified===true,
        financialPostingAuthorized:false,payoutAuthorized:false});
    }
  });
}
module.exports=Object.freeze({createBuyerVerifiedTestCustodyBridge});
