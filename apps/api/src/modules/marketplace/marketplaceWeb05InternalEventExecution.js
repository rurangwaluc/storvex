"use strict";
/* STORVEX WEB-05: internal event -> existing restricted producer.
 * Not an HTTP handler. No signing secret, database grants or provider calls.
 * The event lookup callback MUST be supplied by a server-owned, authenticated
 * event source; the protected PostgreSQL enqueue function rechecks eligibility.
 */
const {createWeb05TrustedTaskProducer} = require('./marketplaceWeb05TrustedTaskProducer');
const ID=/^[A-Za-z0-9_-]{1,100}$/;
function deny(code){throw Object.assign(new Error(code),{code});}
function exact(v,fields){return !!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===fields;}
function createWeb05InternalEventExecution({enabled=false,producerDb,resolveServerEvent}={}){
 if(enabled!==true)return Object.freeze({async enqueue(){deny('WEB05_EVENT_EXECUTION_DISABLED');}});
 if(typeof producerDb?.$transaction!=='function'||typeof resolveServerEvent!=='function')deny('WEB05_EVENT_SOURCE_REQUIRED');
 const producer=createWeb05TrustedTaskProducer({enabled:true,db:producerDb});
 let active=new Set();
 return Object.freeze({
  async enqueue(eventKey){
   if(typeof eventKey!=='string'||!ID.test(eventKey))deny('WEB05_INVALID_EVENT_KEY');
   if(active.has(eventKey))deny('WEB05_EVENT_ALREADY_PROCESSING');
   active.add(eventKey);
   try{
    // No payments, amounts, provider responses or instructions are accepted
    // from eventKey. Only the backend's trusted event resolver may supply IDs.
    const result=await resolveServerEvent(eventKey);
    if(!exact(result,'eventKey,kind,recordId,tenantId')||result.eventKey!==eventKey||
       !['PAYMENT','TRANSFER'].includes(result.kind)||
       typeof result.tenantId!=='string'||!ID.test(result.tenantId)||
       typeof result.recordId!=='string'||!ID.test(result.recordId))deny('WEB05_EVENT_SOURCE_UNTRUSTED');
    const ack=await producer.enqueue(Object.freeze({kind:result.kind,tenantId:result.tenantId,recordId:result.recordId}));
    if(!exact(ack,'financialReleaseAuthorized,jobId,state')||ack.financialReleaseAuthorized!==false)
      deny('WEB05_EVENT_ENQUEUE_UNTRUSTED');
    return Object.freeze({jobId:ack.jobId,state:ack.state,financialReleaseAuthorized:false});
   }finally{active.delete(eventKey);}
  }
 });
}
module.exports=Object.freeze({createWeb05InternalEventExecution});
