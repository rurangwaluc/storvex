'use strict';
/** UNMOUNTED review-only positive issuer contract.
 * Independent server-only verification, atomic restricted database issuance and
 * independent committed read-back are mandatory. This module itself supplies
 * no verifier, signing key, database grant, HTTP endpoint or provider transport.
 */
const REF=/^svx_live_[A-Za-z0-9_-]{12,90}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const K=['reference','tenantId','orderId','intentId','attemptId'];
function deny(){const e=new Error('M6_POSITIVE_APPROVAL_UNAVAILABLE');e.code=e.message;e.status=503;throw e;}
function same(a,b){return !!a&&K.every(k=>typeof b[k]==='string'&&a[k]===b[k]);}
function immutableCore(c){
 if(!c||c.source!=='RESTRICTED_POSTGRES_COMMITTED_CUSTODY'||!REF.test(c.reference||'')||
 !UUID.test(c.tenantId||'')||!UUID.test(c.orderId||'')||!c.intentId||!c.attemptId||
 c.commissionRateBps!==300||c.commissionBaseKind!=='ITEM_SUBTOTAL'||
 c.sellerBearsProviderFee!==true||c.policyApproved!==true||c.stockReserved!==true||
 c.idempotencyReserved!==true||c.paymentVerified===true||c.payoutAuthorized!==false||c.financialReleaseAuthorized!==false)deny();
 return Object.freeze(Object.fromEntries(K.map(k=>[k,c[k]])));
}
/** A server bootstrap must inject independent signed evidence verifiers and a
 * least-privilege SQL executor that atomically commits immutable approval + audit.
 * This function is not mounted or called until these have been independently accepted.
 */
async function issueM6VerifiedProviderApproval({reference,enabled=false,env=process.env,readCommittedCustody,
 verifyPlatformOwnerSignature,verifySellerOwnership,verifyMerchantReadiness,
 verifyWebhookReadiness,verifyRecoveryReadiness,verifyCheckoutReview,
 commitRestrictedApproval,readRestrictedApproval}={}){
 if(enabled!==true||env.NODE_ENV==='production'||env.STORVEX_MARKETPLACE_FLW_LIVE_ENABLED==='true'||!REF.test(reference||''))deny();
 const functions=[readCommittedCustody,verifyPlatformOwnerSignature,verifySellerOwnership,verifyMerchantReadiness,verifyWebhookReadiness,verifyRecoveryReadiness,verifyCheckoutReview,commitRestrictedApproval,readRestrictedApproval];
 if(functions.some(f=>typeof f!=='function'))deny();
 const c=immutableCore(await readCommittedCustody(reference));if(c.reference!==reference)deny();
 const types=['PLATFORM_OWNER_SIGNED','SELLER_OWNERSHIP','MERCHANT_ACCOUNT','WEBHOOK_READY','RECOVERY_READY','CHECKOUT_REVIEW'];
 const verifiers=[verifyPlatformOwnerSignature,verifySellerOwnership,verifyMerchantReadiness,verifyWebhookReadiness,verifyRecoveryReadiness,verifyCheckoutReview];
 const evidence=[];
 for(let i=0;i<verifiers.length;i++){
  const proof=await verifiers[i](c);
  if(!same(proof,c)||proof.type!==types[i]||proof.verified!==true||proof.signatureVerified!==true||
    typeof proof.evidenceId!=='string'||proof.evidenceId.length<12||
    typeof proof.verifiedAt!=='string'||Number.isNaN(Date.parse(proof.verifiedAt))||
    typeof proof.expiresAt!=='string'||Number.isNaN(Date.parse(proof.expiresAt))||
    Date.parse(proof.expiresAt)<=Date.now()||Date.parse(proof.verifiedAt)>Date.now()+300000)deny();
  evidence.push(Object.freeze({type:types[i],evidenceId:proof.evidenceId,verifiedAt:proof.verifiedAt,expiresAt:proof.expiresAt}));
 }
 if(new Set(evidence.map(x=>x.evidenceId)).size!==evidence.length)deny();
 const committed=await commitRestrictedApproval(Object.freeze({core:c,evidence:Object.freeze(evidence)}));
 if(!same(committed,c)||committed.source!=='RESTRICTED_SERVER_DB_TRANSACTION'||committed.committed!==true||
 committed.immutableAuditCommitted!==true||committed.providerCheckoutAuthorized!==true)deny();
 const readback=await readRestrictedApproval(reference);
 if(!same(readback,c)||readback.source!=='RESTRICTED_SERVER_DB_TRANSACTION'||
 readback.committed!==true||readback.restrictedReaderVerified!==true||readback.checkoutReviewApproved!==true||
 readback.providerCheckoutAuthorized!==true||readback.paymentVerified!==false||
 readback.payoutAuthorized!==false||readback.financialReleaseAuthorized!==false||
 readback.approvalId!==committed.approvalId||typeof readback.approvalId!=='string'||
 readback.approvalId.length<12)deny();
 return Object.freeze({...c,approvalId:readback.approvalId,source:readback.source,
 committed:true,restrictedReaderVerified:true,checkoutReviewApproved:true,
 providerCheckoutAuthorized:true,paymentVerified:false,payoutAuthorized:false,financialReleaseAuthorized:false});
}
module.exports=Object.freeze({issueM6VerifiedProviderApproval});
