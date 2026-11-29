'use strict';
/* Private backend composition only. No route, no scheduler, no start-on-import.
 * The supplied authorization callback MUST perform server-side origin checks.
 * PostgreSQL queue function independently validates eligible source records.
 * Never pass credentials, amounts, or provider JSON in event arguments.
 */
const {createWeb05SignedEventAdmission}=require('./marketplaceWeb05SignedEventAdmission');
const {createWeb05VerificationBridge}=require('./marketplaceWeb05VerificationBridge');
const ID=/^[A-Za-z0-9_-]{1,100}$/;
function fail(reason){throw Object.assign(new Error(reason),{code:reason});}
function sameFields(o,fields){return !!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===fields;}
function createWeb05PrivateLifecycleHost({enabled=false,producerDb,workerDb,signingKey,flutterwaveKey,fetchImpl,authorizeInternalEvent}={}){
  if(enabled!==true)return Object.freeze({async enqueue(){fail('WEB05_HOST_DISABLED');},async processOnce(){fail('WEB05_HOST_DISABLED');}});
  if(typeof authorizeInternalEvent!=='function'||!producerDb||!workerDb||producerDb===workerDb||
    typeof signingKey!=='string'||Buffer.byteLength(signingKey)<32||
    typeof flutterwaveKey!=='string'||typeof fetchImpl!=='function')fail('WEB05_HOST_DEPENDENCIES');
  const admission=createWeb05SignedEventAdmission({key:signingKey});
  const bridge=createWeb05VerificationBridge({enabled:true,producerDb,workerDb,
    resolveTrustedEvent:admission.resolveTrustedEvent,
    secretKey:flutterwaveKey,fetchImpl});
  return Object.freeze({
    async enqueue(context){
      // `context` is NOT an HTTP request, a browser payload, or an authorization proof.
      // The trusted callback owns the full authorization decision and canonical IDs.
      const record=await authorizeInternalEvent(context);
      if(!sameFields(record,'kind,recordId,tenantId')||
        !['PAYMENT','TRANSFER'].includes(record.kind)||!ID.test(record.tenantId||'')||!ID.test(record.recordId||''))
        fail('WEB05_HOST_UNTRUSTED_EVENT');
      const token=admission.issue(record);
      const result=await bridge.enqueueEvent(token);
      if(!sameFields(result,'financialReleaseAuthorized,jobId,state')||result.financialReleaseAuthorized!==false)
        fail('WEB05_HOST_ENQUEUE_FAILED');
      return result;
    },
    async processOnce(){
      const r=await bridge.processOnce();
      if(!sameFields(r,'financialReleaseAuthorized,processed')||r.financialReleaseAuthorized!==false)
        fail('WEB05_HOST_PROCESS_FAILED');
      return r;
    }
  });
}
module.exports=Object.freeze({createWeb05PrivateLifecycleHost});
