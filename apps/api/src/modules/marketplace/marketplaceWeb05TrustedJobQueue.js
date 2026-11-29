"use strict";
/* WEB-05: server-only leased verification task boundary.
 * No HTTP registration, no SQL schema modification, no automatic execution.
 * Calling this module does NOT establish trusted producer authentication:
 * queue implementation and its privilege boundary must be installed/audited.
 */
const ID=/^[A-Za-z0-9_-]{1,100}$/;
const TOKEN=/^[A-Za-z0-9_-]{24,200}$/;
const allowed=new Set(['PAYMENT','TRANSFER']);
function fail(code){const e=new Error(code);e.code=code;throw e;}
function validJob(row){
 return row && Object.keys(row).sort().join(',')==='jobId,kind,leaseToken,recordId,tenantId' &&
 ID.test(row.jobId)&&ID.test(row.tenantId)&&ID.test(row.recordId)&&
 allowed.has(row.kind)&&TOKEN.test(row.leaseToken);
}
function createWeb05TrustedJobQueue({enabled=false,claim,acknowledge,retry}={}){
 let leased=null;
 function available(){if(enabled!==true) fail('WEB05_QUEUE_DISABLED');
   if(typeof claim!=='function'||typeof acknowledge!=='function'||typeof retry!=='function') fail('WEB05_QUEUE_DEPENDENCIES_REQUIRED');}
 return Object.freeze({
   async nextJob(){
     available(); if(leased!==null) fail('WEB05_QUEUE_LEASE_IN_PROGRESS');
     const row=await claim();
     if(row===null)return null;
     if(!validJob(row))fail('WEB05_QUEUE_INVALID_CLAIM');
     leased=Object.freeze({...row});
     return Object.freeze({kind:row.kind,tenantId:row.tenantId,recordId:row.recordId});
   },
   async complete(result){
     available();if(!leased)fail('WEB05_QUEUE_NO_LEASE');
     if(!result||result.reviewed!==true||result.financialReleaseAuthorized!==false||
       result.postingAuthorized!==false||!['NEW','DUPLICATE'].includes(result.disposition))
       fail('WEB05_QUEUE_UNTRUSTED_RESULT');
     const row=leased;
     const receipt=await acknowledge(Object.freeze({jobId:row.jobId,leaseToken:row.leaseToken}));
     if(receipt!==true)fail('WEB05_QUEUE_ACK_FAILED');
     leased=null;
     return Object.freeze({processed:true,financialReleaseAuthorized:false});
   },
   async fail(){
     available();if(!leased)fail('WEB05_QUEUE_NO_LEASE');
     const row=leased;
     const receipt=await retry(Object.freeze({jobId:row.jobId,leaseToken:row.leaseToken}));
     if(receipt!==true)fail('WEB05_QUEUE_RETRY_FAILED');
     leased=null;
     return Object.freeze({retryScheduled:true,financialReleaseAuthorized:false});
   }
 });
}
/* Orchestrates exactly one leased task; never swallows worker failure.
 * If acknowledgement fails, lease remains held; a durable DB queue must
 * provide timeout-based recovery and reject stale lease tokens. */
async function runOneWeb05Verification({enabled=false,queue,worker}={}){
 if(enabled!==true)fail('WEB05_QUEUE_DISABLED');
 if(typeof queue?.nextJob!=='function'||typeof queue?.complete!=='function'||
 typeof queue?.fail!=='function'||typeof worker?.runNext!=='function')fail('WEB05_QUEUE_DEPENDENCIES_REQUIRED');
 // The worker's nextJob closure MUST be queue.nextJob; never pass caller jobs.
 try{
   const result=await worker.runNext();
   // runNext may return null only for a queue with no work, depending on adapter.
   if(result===null)return Object.freeze({processed:false});
   return await queue.complete(result);
 }catch(err){
   // Retry only if a task was actually leased; absent lease remains an error.
   try{await queue.fail();}catch{/* preserve original failure */}
   throw err;
 }
}
module.exports=Object.freeze({createWeb05TrustedJobQueue,runOneWeb05Verification});
