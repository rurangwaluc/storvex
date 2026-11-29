'use strict';
/* WEB-05 internal verification bridge. No HTTP route, scheduler, or startup side effects.
 * The event resolver is a trusted server-side dependency and must enforce authorization
 * and provenance; this module does not create that authority. Disabled by default.
 * It never accepts amounts, provider responses, or financial release commands.
 */
const {createWeb05TrustedTaskProducer}=require('./marketplaceWeb05TrustedTaskProducer');
const {createWeb05VerificationRuntime}=require('./marketplaceWeb05VerificationRuntime');
const TOKEN=/^[A-Za-z0-9_-]{1,100}$/;
const EVENT_TOKEN=/^[A-Za-z0-9_.-]{20,512}$/;
function stop(code){throw Object.assign(new Error(code),{code});}
const hasOwn=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
function createWeb05VerificationBridge(options={}) {
  if(options.enabled!==true) return Object.freeze({
    async enqueueEvent(){stop('WEB05_BRIDGE_DISABLED');},
    async processOnce(){stop('WEB05_BRIDGE_DISABLED');},
  });
  const {producerDb,workerDb,resolveTrustedEvent,secretKey,fetchImpl}=options;
  if(!producerDb||!workerDb||producerDb===workerDb||
     typeof producerDb.$transaction!=='function'||
     typeof workerDb.$transaction!=='function'||
     typeof resolveTrustedEvent!=='function'||
     typeof fetchImpl!=='function'||
     typeof secretKey!=='string')stop('WEB05_BRIDGE_DEPENDENCIES_REQUIRED');
  // No export of the underlying DB clients or provider transport.
  const producer=createWeb05TrustedTaskProducer({enabled:true,db:producerDb});
  const runtime=createWeb05VerificationRuntime({enabled:true,db:workerDb,secretKey,fetchImpl});
  return Object.freeze({
    async enqueueEvent(eventId){
      if(typeof eventId!=='string'||!EVENT_TOKEN.test(eventId))stop('WEB05_BRIDGE_EVENT_ID_INVALID');
      // resolveTrustedEvent must itself authenticate the event and authorize the
      // event origin.  Never resolve an arbitrary payment based on browser input.
      const record=await resolveTrustedEvent(eventId);
      if(!record||typeof record!=='object'||Array.isArray(record)||
        Object.keys(record).sort().join(',')!=='eventId,kind,recordId,tenantId' ||
        !hasOwn(record,'eventId')||record.eventId!==eventId||
        !['PAYMENT','TRANSFER'].includes(record.kind)||
        typeof record.recordId!=='string'||!TOKEN.test(record.recordId)||
        typeof record.tenantId!=='string'||!TOKEN.test(record.tenantId))
        stop('WEB05_BRIDGE_EVENT_NOT_TRUSTED');
      const result=await producer.enqueue(Object.freeze({kind:record.kind,tenantId:record.tenantId,recordId:record.recordId}));
      if(result?.financialReleaseAuthorized!==false)stop('WEB05_BRIDGE_PRODUCER_RELEASE_DENIED');
      return Object.freeze({jobId:result.jobId,state:result.state,financialReleaseAuthorized:false});
    },
    async processOnce(){
      const result=await runtime.runOnce();
      if(result?.financialReleaseAuthorized!==false||typeof result.processed!=='boolean')
        stop('WEB05_BRIDGE_WORKER_RELEASE_DENIED');
      return Object.freeze({processed:result.processed,financialReleaseAuthorized:false});
    },
  });
}
module.exports=Object.freeze({createWeb05VerificationBridge});
