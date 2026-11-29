'use strict';
/** Default-disabled server-only integration boundary. Not mounted. No provider calls.
 * resolveAuthenticatedBuyer MUST be provided by existing verified customer-session
 * middleware and MUST NOT derive principal from req.body/query/headers alone.
 * reservePendingCustody MUST be bound to the existing restricted M6 bridge.
 */
const {eligible}=require('./marketplaceM6OnlineOrderEligibility');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY=/^[A-Za-z0-9_-]{12,160}$/;
function refuse(code){throw Object.assign(new Error(code),{code,status:403});}
function createM6AuthenticatedBuyerHandoff({env={},resolveAuthenticatedBuyer,loadVerifiedOrder,reservePendingCustody}={}){
  if(!['test','development'].includes(env.NODE_ENV)||
     env.STORVEX_M6_AUTHENTICATED_HANDOFF_REVIEW_ENABLED!=='true'||
     env.STORVEX_M6_LIVE_PILOT_ENABLED==='true'||env.FLUTTERWAVE_LIVE_ENABLED==='true')
    refuse('M6_AUTH_HANDOFF_DISABLED');
  if(typeof resolveAuthenticatedBuyer!=='function'||typeof loadVerifiedOrder!=='function'||
     typeof reservePendingCustody!=='function')refuse('M6_AUTH_HANDOFF_DEPENDENCIES_REQUIRED');
  return async function handoff({request,orderId,idempotencyKey}={}){
    // These are the ONLY accepted external fields. Never accept a caller buyerId,
    // tenantId, amount, sessionHandle, commission, reference, or provider response.
    if(!UUID.test(orderId||'')||!KEY.test(idempotencyKey||''))refuse('M6_AUTH_HANDOFF_INPUT_DENIED');
    const principal=await resolveAuthenticatedBuyer(request);
    if(!principal||Object.getPrototypeOf(principal)!==Object.prototype||
       !UUID.test(principal.buyerId||'')||!KEY.test(principal.sessionHandle||'')||
       principal.active!==true||principal.verified!==true||
       Object.keys(principal).sort().join(',')!=='active,buyerId,sessionHandle,verified')
      refuse('M6_AUTH_HANDOFF_PRINCIPAL_DENIED');
    const order=await loadVerifiedOrder({orderId,buyerId:principal.buyerId});
    const approved=eligible({order,buyerId:principal.buyerId});
    const result=await reservePendingCustody({buyerId:principal.buyerId,
      sessionHandle:principal.sessionHandle,orderId,idempotencyKey});
    if(!result||result.orderId!==orderId||result.tenantId!==approved.tenantId||
       result.amount!==approved.amount||result.currency!=='RWF'||
       result.status!=='CUSTODY_COMMITTED_REVIEW_ONLY'||
       result.paymentVerified!==false||result.checkoutAuthorized!==false||
       result.providerCheckoutAuthorized!==false||result.postingAuthorized!==false||
       result.payoutAuthorized!==false||result.financialReleaseAuthorized!==false)
      refuse('M6_AUTH_HANDOFF_CUSTODY_RESULT_DENIED');
    return Object.freeze({status:'PENDING_PAYMENT_REVIEW_ONLY',orderId,
      reference:result.reference,amount:approved.amount,currency:'RWF',paymentVerified:false});
  };
}
module.exports=Object.freeze({createM6AuthenticatedBuyerHandoff});
