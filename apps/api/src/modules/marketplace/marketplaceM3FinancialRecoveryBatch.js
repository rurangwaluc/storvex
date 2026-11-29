'use strict';
/**
 * Explicit bounded, TEST-only M3 financial recovery entry boundary.
 * Runs in a separate worker process; never imported by server.js.
 * Delegates all queue leasing, role attestation, finalization and ACK/retry to
 * marketplaceM3PaymentFinalizationHost. No connections or side effects on import.
 */
const {createM3PaymentFinalizationHost} = require('./marketplaceM3PaymentFinalizationHost');
function deny(code) { throw Object.assign(new Error(code), {code}); }
function createM3FinancialRecoveryBatch({enabled=false, postingApproved=false, env={}, queueDb, finalizer, maxJobs=1}={}) {
  if (enabled!==true || postingApproved!==true ||
      env.NODE_ENV!=='development' ||
      env.STORVEX_MARKETPLACE_FLW_SANDBOX!=='true' ||
      env.FLUTTERWAVE_LIVE_ENABLED!=='false' ||
      env.STORVEX_M3_FINANCIAL_RECOVERY_ENABLED!=='true' ||
      env.STORVEX_PRIVATE_FINALIZER_ENABLED!=='true' ||
      env.STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED!=='true' ||
      env.STORVEX_M3_RECOVERY_ENABLED==='true' ||
      env.STORVEX_M3_PRIVATE_WEBHOOK_HOST_ENABLED==='true')
    deny('SVX_M3_FINANCIAL_BATCH_DISABLED');
  if (!Number.isSafeInteger(maxJobs) || maxJobs<1 || maxJobs>25)
    deny('SVX_M3_FINANCIAL_BATCH_LIMIT');
  // Host itself rejects missing dependencies and proves the custody SQL role
  // for every transaction. No browser/API Prisma client is accepted by policy.
  const host=createM3PaymentFinalizationHost({enabled:true,postingApproved:true,env,queueDb,finalizer});
  let running=false;
  return Object.freeze({
    async runBatch() {
      if (running) deny('SVX_M3_FINANCIAL_BATCH_BUSY');
      running=true;
      let posted=0;
      try {
        for(let n=0;n<maxJobs;n++) {
          const result=await host.processOnce();
          if (!result || typeof result.processed!=='boolean' ||
              result.financialReleaseAuthorized!==false || result.payoutAuthorized!==false)
            deny('SVX_M3_FINANCIAL_BATCH_UNTRUSTED_RESULT');
          if (!result.processed) return Object.freeze({processed:posted,empty:true,
            financialReleaseAuthorized:false,payoutAuthorized:false});
          if (result.paymentIntentStatus!=='PAID' ||
              !['NEW','DUPLICATE'].includes(result.disposition))
            deny('SVX_M3_FINANCIAL_BATCH_UNTRUSTED_RESULT');
          posted++;
        }
        return Object.freeze({processed:posted,empty:false,
          financialReleaseAuthorized:false,payoutAuthorized:false});
      } finally {running=false;}
    }
  });
}
module.exports=Object.freeze({createM3FinancialRecoveryBatch});
