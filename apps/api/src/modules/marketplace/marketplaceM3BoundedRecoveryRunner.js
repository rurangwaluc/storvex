'use strict';
/**
 * Explicit, single-process, bounded invocation of the existing trusted WEB-05
 * verification bridge. No timer, HTTP route, startup hook or DB connection.
 * runOnce leases/acks using the existing restricted database runtime.
 * This runner only accepts custody-review output; it never triggers posting.
 */
function denied(code) {const error=new Error(code);error.code=code;throw error;}
function createM3BoundedRecoveryRunner({enabled=false,env={},bridge,maxJobs=1}={}) {
  if(enabled!==true || env.NODE_ENV!=='development' ||
    env.STORVEX_MARKETPLACE_FLW_SANDBOX!=='true' ||
    env.FLUTTERWAVE_LIVE_ENABLED!=='false' ||
    env.STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED==='true' ||
    env.STORVEX_M3_RECOVERY_ENABLED!=='true') denied('SVX_M3_RUNNER_DISABLED');
  if(!bridge || typeof bridge.processOnce!=='function' ||
    !Number.isSafeInteger(maxJobs) || maxJobs<1 || maxJobs>25)
    denied('SVX_M3_RUNNER_INVALID_DEPENDENCIES');
  let running=false;
  return Object.freeze({
    async runBatch() {
      if(running) denied('SVX_M3_RUNNER_BUSY');
      running=true;
      let reviewed=0;
      try {
        for(let index=0;index<maxJobs;index++){
          const result=await bridge.processOnce();
          if(!result || typeof result!=='object' ||
             typeof result.processed!=='boolean' ||
             result.financialReleaseAuthorized!==false ||
             result.postingAuthorized===true || result.payoutAuthorized===true)
            denied('SVX_M3_RUNNER_UNTRUSTED_RESULT');
          if(result.processed===false) return Object.freeze({reviewed,empty:true,
            financialReleaseAuthorized:false,postingAuthorized:false,payoutAuthorized:false});
          reviewed++;
        }
        return Object.freeze({reviewed,empty:false,financialReleaseAuthorized:false,
          postingAuthorized:false,payoutAuthorized:false});
      } finally {running=false;}
    }
  });
}
module.exports=Object.freeze({createM3BoundedRecoveryRunner});
