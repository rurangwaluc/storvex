"use strict";
/* STORVEX WEB-05 - explicit trusted-worker capture review, NEVER release authority.
 * Not an HTTP handler. No provider request, SQL, write, or wallet operation unless
 * the host explicitly enables and injects separate trusted dependencies.
 * The persistent DB writer is NOT provided or granted by this package.
 */
const {verifyProviderReview} = require('./marketplaceWeb05ProviderVerificationReview');
const SHA256=/^[0-9a-f]{64}$/;
const ID=/^[A-Za-z0-9_-]{1,100}$/;
const AMOUNT=/^[1-9][0-9]{0,18}$/;
function fail(code){const e=new Error(code);e.code=code;throw e;}
async function reviewAndCapture({enabled=false,kind,tenantId,recordId,loadExpected,secretKey,transport,captureEvidence}={}) {
  if(enabled!==true) fail('WEB05_CAPTURE_DISABLED');
  if(!ID.test(tenantId||'')||!ID.test(recordId||'')||!['PAYMENT','TRANSFER'].includes(kind)) fail('WEB05_CAPTURE_IDENTITY_INVALID');
  if(typeof loadExpected!=='function'||typeof transport!=='function'||typeof captureEvidence!=='function') fail('WEB05_CAPTURE_DEPENDENCY_REQUIRED');
  // Verify within this invocation; never accept a caller-provided candidate.
  const review=await verifyProviderReview({enabled:true,kind,tenantId,recordId,loadExpected,secretKey,transport});
  if(review.tenantId!==tenantId||review.recordId!==recordId||review.kind!==kind||
     !SHA256.test(review.providerResponseSha256)||!AMOUNT.test(review.amount)||
     review.financialReleaseAuthorized!==false||review.postingAuthorized!==false) fail('WEB05_CAPTURE_REVIEW_INVALID');
  const capture=Object.freeze({kind,tenantId,recordId,provider:'FLUTTERWAVE',providerId:review.providerId,
    reference:review.reference,currency:review.currency,amount:review.amount,
    payloadSha256:review.providerResponseSha256,verifiedAt:review.verifiedAt,
    verificationMethod:'PROVIDER_REQUERY',financialReleaseAuthorized:false});
  // Worker must prove this function is granted only to its isolated role, recheck
  // tenant-linked DB records under locks, enforce unique keys and fixed parameters.
  // Calling an injected writer is NOT proof of independent provider authenticity.
  const recorded=await captureEvidence(capture);
  if(!recorded||!['NEW','DUPLICATE'].includes(recorded.disposition)||
     recorded.tenantId!==tenantId||recorded.recordId!==recordId||
     recorded.payloadSha256!==capture.payloadSha256||
     recorded.financialReleaseAuthorized!==false) fail('WEB05_CAPTURE_ACK_INVALID');
  return Object.freeze({reviewed:true,disposition:recorded.disposition,
    financialReleaseAuthorized:false,postingAuthorized:false,
    message:'Evidence capture reviewed; independently trusted custody and financial release not attested.'});
}
module.exports=Object.freeze({reviewAndCapture});
