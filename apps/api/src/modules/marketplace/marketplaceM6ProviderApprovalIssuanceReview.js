'use strict';
/** Unmounted M6 approval-review workflow. No provider-checkout authority is emitted.
 * All evidence checkers must be independently implemented against trusted server data.
 * This module must not accept a client-supplied approval or bypass the restricted DB reader.
 */
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REF=/^svx_live_[A-Za-z0-9_-]{12,90}$/;
function denied() {const e=new Error('M6_PROVIDER_ISSUANCE_NOT_AUTHORIZED');e.code=e.message;e.status=503;throw e;}
function equalsCore(x,core){return x && x.reference===core.reference && x.tenantId===core.tenantId && x.orderId===core.orderId && x.intentId===core.intentId && x.attemptId===core.attemptId;}
async function reviewM6ProviderApproval({reference,readCommittedCustody,verifySellerOwner,verifyMerchantAccount,verifyWebhookReadiness,verifyRecoveryReadiness,verifyFinancialPolicy,recordReviewedEvidence}={}) {
  if(!REF.test(reference||'')) denied();
  const deps=[readCommittedCustody,verifySellerOwner,verifyMerchantAccount,verifyWebhookReadiness,verifyRecoveryReadiness,verifyFinancialPolicy,recordReviewedEvidence];
  if(deps.some(x=>typeof x!=='function')) denied();
  const custody=await readCommittedCustody(reference);
  if(!custody || custody.source!=='RESTRICTED_POSTGRES_COMMITTED_CUSTODY' ||
      !equalsCore(custody,custody) || custody.reference!==reference || !UUID.test(custody.tenantId||'') || !UUID.test(custody.orderId||'') ||
      typeof custody.intentId!=='string'||!custody.intentId||typeof custody.attemptId!=='string'||!custody.attemptId||
      custody.commissionRateBps!==300 || custody.commissionBaseKind!=='ITEM_SUBTOTAL' ||
      custody.sellerBearsProviderFee!==true || custody.policyApproved!==true || custody.stockReserved!==true ||
      custody.idempotencyReserved!==true || custody.payoutAuthorized!==false || custody.financialReleaseAuthorized!==false) denied();
  const core=Object.freeze({reference,tenantId:custody.tenantId,orderId:custody.orderId,intentId:custody.intentId,attemptId:custody.attemptId});
  // Each independent verifier returns an attestation bound to this exact custody; no truthy shortcuts.
  const checkers=[verifySellerOwner,verifyMerchantAccount,verifyWebhookReadiness,verifyRecoveryReadiness,verifyFinancialPolicy];
  const evidence=[];
  for(const check of checkers) {
    const result=await check(core);
    if(!equalsCore(result,core)||result.verified!==true||typeof result.evidenceId!=='string'||result.evidenceId.length<12) denied();
    evidence.push(result.evidenceId);
  }
  const record=await recordReviewedEvidence(Object.freeze({core,evidence:Object.freeze(evidence),status:'REVIEWED_NOT_APPROVED'}));
  if(!equalsCore(record,core) || record.committed!==true || record.status!=='REVIEWED_NOT_APPROVED') denied();
  // Prevent this result being passed as trusted approval to the LIVE adapter/orchestrator.
  return Object.freeze({...core,source:'M6_NON_AUTHORIZING_APPROVAL_REVIEW',
      reviewRecorded:true,providerCheckoutAuthorized:false,checkoutReviewApproved:false,
      paymentVerified:false,payoutAuthorized:false,financialReleaseAuthorized:false});
}
module.exports=Object.freeze({reviewM6ProviderApproval});
