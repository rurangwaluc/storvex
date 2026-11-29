'use strict';
// Authenticated Flutterwave TEST observation -> immutable review-only custody.
// An observation is NOT business-identity verification, fee-policy authorization, or a seller split approval.
const {createHmac} = require('node:crypto');
const {reviewFlutterwaveTestSellerSubaccount} = require('./marketplaceSellerSubaccountProviderReview');
const ID = /^[A-Za-z0-9_-]{12,100}$/;
const SHA = /^[a-f0-9]{64}$/;
const SQL = 'SELECT public."marketplaceM3CommitSellerProviderObservation"($1,$2,$3,$4) AS observation';
function deny(){const e = new Error('M3_PROVIDER_OBSERVATION_UNAVAILABLE');e.code=e.message;throw e;}
async function recordFlutterwaveTestSellerObservation({
  attemptId,reference,tenantId,loadCandidate,env=process.env,
  fetchImpl=globalThis.fetch,runObservationWrite
}={}){
  if (!ID.test(attemptId||'') || !ID.test(reference||'') ||
      !ID.test(tenantId||'') || typeof loadCandidate!=='function' ||
      typeof fetchImpl!=='function' || typeof runObservationWrite!=='function' ||
      env.NODE_ENV!=='development' || env.STORVEX_MARKETPLACE_FLW_SANDBOX!=='true' ||
      env.FLUTTERWAVE_LIVE_ENABLED!=='false' ||
      !/^FLWSECK_TEST-[A-Za-z0-9_-]+$/.test(env.STORVEX_MARKETPLACE_FLW_TEST_SECRET||'') ||
      !/^[A-Za-z0-9_-]{32,}$/.test(env.STORVEX_SELLER_DESTINATION_HMAC_SECRET||''))deny();
  // Existing implementation authenticates provider API, validates pagination,
  // checks tenant-owned candidate and bank/account fingerprint in constant time.
  let review;
  try {review=await reviewFlutterwaveTestSellerSubaccount({
    tenantId,loadCandidate,env,fetchImpl
  });} catch {deny();}
  if(review?.reviewOnly!==true || review.providerListingMatched!==true ||
     review.destinationFingerprintMatched!==true ||
     review.providerBusinessIdentityVerified!==false ||
     review.providerFeeTermsVerified!==false ||
     review.financialOperationsEnabled!==false ||
     review.tenantId!==tenantId) deny();
  const digest=createHmac('sha256',env.STORVEX_SELLER_DESTINATION_HMAC_SECRET)
    .update(JSON.stringify(['STORVEX_M3_PROVIDER_OBSERVATION_V1',attemptId,reference,
      tenantId,review.providerSubaccountId,'RW','RWF']))
    .digest('hex');
  if(!SHA.test(digest))deny();
  // SQL derives tenant/seller/policy from committed buyer attempt; no caller supplied
  // seller, amounts, flags, commission or verification status is passed to SQL.
  let rows;
  try {rows=await runObservationWrite({sql:SQL,params:[attemptId,reference,digest,
    `flw_test_review_${digest.slice(0,40)}`]});}catch{deny();}
  const o=rows?.[0]?.observation;
  if(!Array.isArray(rows)||rows.length!==1||
    o?.status!=='REVIEW_ONLY'||o.reviewOnly!==true||
    o.checkoutAuthorized!==false||o.paymentVerified!==false||
    o.providerBusinessIdentityVerified!==false||o.feePolicyApproved!==false||
    o.payoutAuthorized!==false||o.tenantId!==tenantId)deny();
  return Object.freeze({...o});
}
module.exports=Object.freeze({SQL,recordFlutterwaveTestSellerObservation});
