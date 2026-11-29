'use strict';

/**
 * Bounded M3 queue-to-finalizer recovery boundary.
 *
 * The injected finalizer is the existing Phase 04/M2 composition: authenticated
 * provider requery, verified evidence, custody and BE08 posting in one restricted
 * SERIALIZABLE transaction. This coordinator owns no SQL, credentials or HTTP
 * surface and cannot authorize a payout.
 */
const ID=/^[A-Za-z0-9_-]{1,100}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LEASE=/^[a-f0-9]{32}$/;

function fail(code,extra={}) {
  throw Object.assign(new Error(code),{code,...extra});
}

function validTask(task) {
  return task && typeof task==='object' && !Array.isArray(task) &&
    UUID.test(task.jobId||'') && LEASE.test(task.leaseToken||'') &&
    ID.test(task.tenantId||'') && ID.test(task.recordId||'') &&
    task.kind==='PAYMENT';
}

function createM3PaymentFinalizationRecovery({
  enabled=false,
  postingApproved=false,
  env={},
  lease,
  finalizer,
  complete,
  retry
}={}) {
  if(enabled!==true || postingApproved!==true ||
     env.NODE_ENV!=='development' ||
     env.STORVEX_MARKETPLACE_FLW_SANDBOX!=='true' ||
     env.FLUTTERWAVE_LIVE_ENABLED==='true' ||
     env.STORVEX_PRIVATE_FINALIZER_ENABLED!=='true' ||
     env.STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED!=='true' ||
     env.STORVEX_M3_FINANCIAL_RECOVERY_ENABLED!=='true') {
    fail('SVX_M3_FINANCIAL_RECOVERY_DISABLED');
  }
  if(typeof lease!=='function' || typeof finalizer?.finalize!=='function' ||
     typeof complete!=='function' || typeof retry!=='function') {
    fail('SVX_M3_FINANCIAL_RECOVERY_DEPENDENCIES');
  }

  let running=false;
  return Object.freeze({
    async processOne() {
      if(running) fail('SVX_M3_FINANCIAL_RECOVERY_BUSY');
      running=true;
      let task=null;
      try {
        task=await lease();
        if(task===null) return Object.freeze({processed:false,
          financialReleaseAuthorized:false,payoutAuthorized:false});
        if(!validTask(task)) fail('SVX_M3_FINANCIAL_RECOVERY_INVALID_LEASE');

        const posted=await finalizer.finalize({
          tenantId:task.tenantId,
          attemptId:task.recordId
        });
        if(!posted || posted.status!=='VERIFIED_POSTED' ||
           !['NEW','DUPLICATE'].includes(posted.disposition) ||
           !ID.test(posted.ledgerEventId||'') ||
           posted.paymentIntentStatus!=='PAID' ||
           posted.financialReleaseAuthorized!==false ||
           posted.payoutAuthorized!==false) {
          fail('SVX_M3_FINANCIAL_RECOVERY_UNTRUSTED_POSTING');
        }

        if(await complete(task.jobId,task.leaseToken)!==true) {
          fail('SVX_M3_FINANCIAL_RECOVERY_ACK_DENIED');
        }
        return Object.freeze({processed:true,disposition:posted.disposition,
          ledgerEventId:posted.ledgerEventId,
          paymentIntentStatus:'PAID',
          financialReleaseAuthorized:false,payoutAuthorized:false});
      } catch(error) {
        if(task && validTask(task)) {
          let retryScheduled=false;
          try {
            retryScheduled=await retry(task.jobId,task.leaseToken)===true;
          } catch { /* lease expiry remains the final recovery path */ }
          fail('SVX_M3_FINANCIAL_RECOVERY_RETRY_REQUIRED',{
            retryScheduled,
            causeCode:typeof error?.code==='string'?error.code:undefined
          });
        }
        throw error;
      } finally {
        running=false;
      }
    }
  });
}

module.exports=Object.freeze({createM3PaymentFinalizationRecovery});
