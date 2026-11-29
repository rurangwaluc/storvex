'use strict';

/** Private M3 financial recovery host. It reuses the existing restricted queue
 * role for lease/ACK only and the separately injected atomic M2/Phase 04
 * finalizer for financial work. Nothing is scheduled or mounted on import. */
const {createWeb05PostgresJobQueue}=require('./marketplaceWeb05PostgresJobQueue');
const {assertRestrictedCustodyConnection}=require('./marketplaceWeb05IsolatedWorker');
const {createM3PaymentFinalizationRecovery}=require('./marketplaceM3PaymentFinalizationRecovery');

function deny(code){throw Object.assign(new Error(code),{code});}

function createM3PaymentFinalizationHost({
  enabled=false,postingApproved=false,env={},queueDb,finalizer
}={}) {
  if(typeof queueDb?.$transaction!=='function' ||
     typeof finalizer?.finalize!=='function') {
    deny('SVX_M3_FINANCIAL_HOST_DEPENDENCIES');
  }
  const restricted=action=>queueDb.$transaction(async tx=>{
    if(typeof tx?.$executeRaw!=='function' || typeof tx?.$queryRaw!=='function')
      deny('SVX_M3_FINANCIAL_HOST_TRANSACTION');
    await tx.$executeRaw`SET LOCAL ROLE storvex_web05_custody_runtime`;
    await assertRestrictedCustodyConnection(tx);
    return action(createWeb05PostgresJobQueue({enabled:true,db:tx}));
  },{maxWait:3000,timeout:10000});

  const recovery=createM3PaymentFinalizationRecovery({enabled,postingApproved,env,
    finalizer,
    lease:()=>restricted(queue=>queue.nextJob()),
    complete:(jobId,leaseToken)=>restricted(queue=>
      queue.acknowledgeFinancialAttempt({jobId,leaseToken})),
    retry:(jobId,leaseToken)=>restricted(queue=>queue.retry({jobId,leaseToken}))});
  return Object.freeze({processOnce:()=>recovery.processOne()});
}

module.exports=Object.freeze({createM3PaymentFinalizationHost});
