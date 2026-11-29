'use strict';
/** Unmounted LIVE provider lifecycle boundary. Must only be wired to a restricted
 * PostgreSQL store with atomic claim/confirm/quarantine and trusted committed
 * authorization reader. No browser values are admitted by this module. */
const { createLivePilotCheckout, pilotCheckoutContract } = require('./marketplaceM6LivePilotCheckout');
const REF = /^svx_live_[A-Za-z0-9_-]{12,90}$/;
const CHECKOUT_URL_PATTERN = /^https:\/\/checkout\.flutterwave\.com\/v3\/hosted\/pay\/[A-Za-z0-9_-]+$/;
const RETURN = 'https://storvex.rw/marketplace/payment/return';
function halt(code='M6_PROVIDER_CUSTODY_DENIED') { const e=new Error(code);e.code=code;e.status=503;throw e; }
function validUrl(s){ if(typeof s!=='string'||s.length>2048||!CHECKOUT_URL_PATTERN.test(s)) return false;
  try { const u=new URL(s);return u.href===s&&!u.username&&!u.password&&!u.search&&!u.hash; }catch{return false;} }
function compareKey(row,key){return row&&row.tenantId===key.tenantId&&row.orderId===key.orderId&&row.reference===key.reference&&row.attemptId===key.attemptId;}
function validateApproval(a,ref) {
 if(!a||a.source!=='RESTRICTED_SERVER_DB_TRANSACTION'||a.reference!==ref||!REF.test(a.reference)||
    typeof a.intentId!=='string'||typeof a.attemptId!=='string'||
    a.committed!==true||a.restrictedReaderVerified!==true||
    a.paymentVerified!==false||a.payoutAuthorized!==false||a.financialReleaseAuthorized!==false||
    a.checkoutReviewApproved!==true||a.idempotencyReserved!==true||
    a.providerCheckoutAuthorized!==true) halt('M6_PROVIDER_APPROVAL_DENIED');
 const key={tenantId:a.tenantId,orderId:a.orderId,intentId:a.intentId,attemptId:a.attemptId,reference:a.reference};
 for(const value of Object.values(key)) if(typeof value!=='string'||value.length<8) halt('M6_PROVIDER_APPROVAL_DENIED');
 return Object.freeze(key);
}
/**
 * loadAuthorization: restricted DB read of a COMMITTED checkout approval (not
 * the M6 custody-review receipt, which is deliberately non-authorizing).
 * store.claim: atomic durable unique checkout-reference reservation returning
 * CLAIMED firstClaim=true, READY with persisted URL, or QUARANTINED/IN_FLIGHT.
 * store.confirm: durable URL save before success response.
 * store.quarantine: durable uncertain outcome. Failed quarantine must still fail.
 * Caller must provide a trusted transport, never directly forward an HTTP request.
 */
async function initiateGuardedM6Checkout({ env=process.env, reference, loadAuthorization, store, transport }={}) {
 if(typeof reference!=='string'||!REF.test(reference)||typeof loadAuthorization!=='function'||
    !store||typeof store.claim!=='function'||typeof store.confirm!=='function'||
    typeof store.quarantine!=='function'||typeof transport!=='function') halt();
 const approval=await loadAuthorization(reference);
 const key=validateApproval(approval,reference);
 // Adapter contract is independently applied BEFORE claiming the provider ref.
 const customer=approval.customer;
 pilotCheckoutContract({env,trusted:approval,customer,redirectUrl:RETURN});
 const claim=await store.claim(key);
 if(!compareKey(claim,key)||claim.committed!==true) halt('M6_PROVIDER_CLAIM_INVALID');
 if(claim.state==='READY'){
   if(!validUrl(claim.checkoutUrl)) halt('M6_PROVIDER_SAVED_URL_INVALID');
   return Object.freeze({status:'PENDING',reference,checkoutUrl:claim.checkoutUrl,reused:true,
     paymentVerified:false,postingAuthorized:false,payoutAuthorized:false});
 }
 if(claim.state!=='CLAIMED'||claim.firstClaim!==true) halt('M6_PROVIDER_RECONCILIATION_REQUIRED');
 let issued;
 try {
   issued=await createLivePilotCheckout({env,trusted:approval,customer,redirectUrl:RETURN,transport});
 } catch(error) {
   try {await store.quarantine(key);} catch {halt('M6_PROVIDER_QUARANTINE_FAILED');}
   halt('M6_PROVIDER_RECONCILIATION_REQUIRED');
 }
 let confirmed;
 try { confirmed=await store.confirm({...key,checkoutUrl:issued.checkoutUrl}); }
 catch {try{await store.quarantine(key);}catch{halt('M6_PROVIDER_QUARANTINE_FAILED');}halt('M6_PROVIDER_RECONCILIATION_REQUIRED');}
 if(!compareKey(confirmed,key)||confirmed.committed!==true||confirmed.state!=='READY'||
    confirmed.checkoutUrl!==issued.checkoutUrl||!validUrl(confirmed.checkoutUrl)) {
   try{await store.quarantine(key);}catch{halt('M6_PROVIDER_QUARANTINE_FAILED');}
   halt('M6_PROVIDER_CONFIRM_INVALID');
 }
 return Object.freeze({status:'PENDING',reference,checkoutUrl:confirmed.checkoutUrl,reused:false,
   paymentVerified:false,postingAuthorized:false,payoutAuthorized:false});
}
module.exports=Object.freeze({initiateGuardedM6Checkout});
