"use strict";
/** Bridges an authenticated webhook's committed attempt to the existing WEB-05
 * trusted queue producer. No provider payload controls financial or queue identity.
 */
const ID=/^[A-Za-z0-9_-]{1,100}$/;
const REF=/^[A-Za-z0-9_-]{12,100}$/;
function fail(code){throw Object.assign(new Error(code),{code});}
function createM3WebhookHostBridge({producer}={}){
  if(typeof producer?.enqueue!=="function")fail("M3_WEBHOOK_PRODUCER_REQUIRED");
  return Object.freeze({
    async enqueue(input){
      if(!input || input.kind!=="PAYMENT" || !ID.test(input.tenantId||"") ||
          !ID.test(input.recordId||"") || !REF.test(input.reference||"") ||
          !Number.isSafeInteger(input.transactionId) || input.transactionId<=0 ||
          Object.keys(input).sort().join(",")!=="kind,recordId,reference,tenantId,transactionId")
        fail("M3_WEBHOOK_INVALID_ATTEMPT_CONTEXT");
      // The producer revalidates the payment identity inside its SQL transaction.
      // The webhook transaction ID and reference are deliberately NOT forwarded
      // to the queue producer or treated as payment verification.
      return producer.enqueue(Object.freeze({kind:"PAYMENT",tenantId:input.tenantId,recordId:input.recordId}));
    }
  });
}
module.exports=Object.freeze({createM3WebhookHostBridge});
