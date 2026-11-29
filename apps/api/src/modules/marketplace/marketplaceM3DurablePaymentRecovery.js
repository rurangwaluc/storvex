'use strict';
/**
 * M3 private, opt-in recovery composition for the existing WEB-05 PostgreSQL queue.
 * Never mounted to HTTP, never schedules itself, never approves financial posting.
 * Its injected lease/complete/retry methods MUST use the existing restricted SQL
 * marketplaceWeb05LeaseVerification/CompleteVerification/RetryVerification.
 * Completion in SQL requires a committed custody row. A custody response alone
 * cannot mark work complete; the database function independently checks it.
 */
const ID=/^[A-Za-z0-9_-]{1,100}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LEASE=/^[a-f0-9]{32}$/;
function fail(code) {const e=new Error(code);e.code=code;throw e;}
function validTask(v) {
  return v && typeof v==='object' && !Array.isArray(v) &&
    UUID.test(v.jobId||'') && LEASE.test(v.leaseToken||'') &&
    ID.test(v.tenantId||'') && ID.test(v.recordId||'') && v.kind==='PAYMENT';
}
function createM3DurablePaymentRecovery({enabled=false,env={},lease,verifyAndCommitCustody,complete,retry}={}) {
  if(enabled!==true || env.NODE_ENV!=='development' ||
     env.STORVEX_MARKETPLACE_FLW_SANDBOX!=='true' ||
     env.FLUTTERWAVE_LIVE_ENABLED==='true' ||
     env.STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED==='true')
    fail('SVX_M3_RECOVERY_DISABLED');
  if([lease,verifyAndCommitCustody,complete,retry].some(x=>typeof x!=='function'))
    fail('SVX_M3_RECOVERY_TRUSTED_DEPENDENCIES_REQUIRED');
  return Object.freeze({
    async processOne() {
      // These DB functions must run on a restricted connection, never browser input.
      const task=await lease();
      if(task===null) return Object.freeze({state:'EMPTY',postingAuthorized:false,payoutAuthorized:false});
      if(!validTask(task)) fail('SVX_M3_RECOVERY_INVALID_LEASE');
      const key=Object.freeze({tenantId:task.tenantId,recordId:task.recordId,kind:'PAYMENT'});
      try {
        const evidence=await verifyAndCommitCustody(key);
        // Do not accept claims of financial posting or release; SQL completion
        // only accepts custody that actually exists in the committed database.
        if(!evidence || evidence.custodyCommitted!==true ||
           !['NEW','DUPLICATE'].includes(evidence.disposition) ||
           evidence.tenantId!==key.tenantId || evidence.recordId!==key.recordId ||
           evidence.postingAuthorized!==false || evidence.payoutAuthorized!==false)
          fail('SVX_M3_RECOVERY_CUSTODY_NOT_CONFIRMED');
        const done=await complete(task.jobId,task.leaseToken);
        if(done!==true) fail('SVX_M3_RECOVERY_SQL_COMPLETION_DENIED');
        return Object.freeze({state:'DONE',custodyCommitted:true,
          postingAuthorized:false,payoutAuthorized:false});
      } catch(error) {
        // Retry is idempotent and DB lease-token scoped. Never silently mark DONE.
        let retried=false;
        try {retried=await retry(task.jobId,task.leaseToken)===true;}catch { /* fail closed */ }
        const denied=Object.assign(new Error('SVX_M3_RECOVERY_RETRY_REQUIRED'),{
          code:'SVX_M3_RECOVERY_RETRY_REQUIRED',retryScheduled:retried,
          causeCode:typeof error?.code==='string'?error.code:undefined
        });
        throw denied;
      }
    }
  });
}
module.exports=Object.freeze({createM3DurablePaymentRecovery});
