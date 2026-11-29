"use strict";
/**
 * Private M3 sandbox-only composition of the existing authenticated Flutterwave
 * TEST GET verifier and existing Phase 04 restricted-posting transaction runtime.
 * Unmounted: no route, provider call, SQL write or worker starts on import.
 * This does not grant database privileges, approve posting or enable payouts.
 */
const {readVerifiedTestCharge}=require('./marketplaceBuyerFlutterwaveTestVerifiedRead');
const {createPhase04FinancialRuntime}=require('./marketplacePhase04FinancialRuntime');
function denied(code){throw Object.assign(new Error(code),{code});}
function createM3SandboxVerifiedFinalizer({enabled=false,postingApproved=false,env={},connect,expectedRole,loadExpected,fetchImpl}={}) {
  if(enabled!==true || env.NODE_ENV!=='development' ||
     env.STORVEX_MARKETPLACE_FLW_SANDBOX!=='true' ||
     env.FLUTTERWAVE_LIVE_ENABLED==='true' ||
     env.STORVEX_PRIVATE_FINALIZER_ENABLED!=='true' ||
     env.STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED!=='true' ||
     postingApproved!==true) denied('SVX_M3_PRIVATE_SANDBOX_DISABLED');
  if(typeof fetchImpl!=='function' || typeof loadExpected!=='function' ||
     typeof connect!=='function' || typeof expectedRole!=='string' ||
     !/^FLWSECK_TEST-[A-Za-z0-9_-]{8,}$/.test(env.STORVEX_MARKETPLACE_FLW_TEST_SECRET||''))
     denied('SVX_M3_TRUSTED_DEPENDENCIES_REQUIRED');
  // Caller cannot replace verifyProvider; trusted DB expectations are rechecked
  // by Phase 04 before and within the restricted SERIALIZABLE transaction.
  const verifyProvider=async ({expected})=>{
    const evidence=await readVerifiedTestCharge({expected,env,fetchImpl});
    if(evidence.providerPaymentVerified!==true || evidence.providerFeeVerified!==true ||
       evidence.feeReconciliationRequired!==false || evidence.quarantineRequired!==true ||
       evidence.financialPostingAuthorized!==false || evidence.payoutAuthorized!==false ||
       evidence.ledgerPosted!==false) denied('SVX_M3_PROVIDER_FEE_RECONCILIATION_REQUIRED');
    return evidence;
  };
  const runtime=createPhase04FinancialRuntime({enabled:true,postingApproved:true,
    env,connect,expectedRole,loadExpected,verifyProvider});
  return Object.freeze({finalize:({tenantId,attemptId}={})=>runtime.finalize({tenantId,attemptId})});
}
module.exports=Object.freeze({createM3SandboxVerifiedFinalizer});
