'use strict';
/**
 * M3 isolated financial worker lifecycle. This is deliberately NOT an API
 * startup hook, timer, CLI, credential store or permission grant.
 * The private composition must supply real restricted DB and verified finalizer
 * dependencies, and is not called until all TEST-only controls are checked.
 */
const {createM3FinancialRecoveryBatch}=require('./marketplaceM3FinancialRecoveryBatch');
function fail(code){throw Object.assign(new Error(code),{code});}
function allowed(env){
  return env.NODE_ENV==='development' &&
    env.STORVEX_MARKETPLACE_FLW_SANDBOX==='true' &&
    env.FLUTTERWAVE_LIVE_ENABLED==='false' &&
    env.STORVEX_M3_FINANCIAL_RECOVERY_ENABLED==='true' &&
    env.STORVEX_PRIVATE_FINALIZER_ENABLED==='true' &&
    env.STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED==='true' &&
    env.STORVEX_M3_RECOVERY_ENABLED!=='true' &&
    env.STORVEX_M3_PRIVATE_WEBHOOK_HOST_ENABLED!=='true';
}
async function runM3FinancialWorkerProcess({enabled=false,postingApproved=false,
  env={},createDependencies,maxJobs=1}={}){
  if(enabled!==true || postingApproved!==true || !allowed(env))
    fail('SVX_M3_FINANCIAL_PROCESS_DISABLED');
  if(typeof createDependencies!=='function' || !Number.isSafeInteger(maxJobs) ||
     maxJobs<1 || maxJobs>25) fail('SVX_M3_FINANCIAL_PROCESS_DEPENDENCIES');
  let dependencies;
  try {
    dependencies=await createDependencies();
    if(!dependencies || typeof dependencies!=='object' ||
       typeof dependencies.queueDb?.$transaction!=='function' ||
       typeof dependencies.finalizer?.finalize!=='function' ||
       typeof dependencies.close!=='function')
      fail('SVX_M3_FINANCIAL_PROCESS_UNTRUSTED_COMPOSITION');
    const batch=createM3FinancialRecoveryBatch({enabled:true,postingApproved:true,
      env,queueDb:dependencies.queueDb,finalizer:dependencies.finalizer,maxJobs});
    return await batch.runBatch();
  } finally {
    if(typeof dependencies?.close==='function') await dependencies.close();
  }
}
module.exports=Object.freeze({runM3FinancialWorkerProcess});
