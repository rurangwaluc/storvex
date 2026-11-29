"use strict";
/* Stage-only worker composition. NO startup action, login or secret loading.
 * Source must be a private authenticated/authorized scheduler: never mount
 * nextJob or runNext onto a browser-visible route.
 */
const {assertRestrictedCustodyConnection}=require('./marketplaceWeb05IsolatedWorker');
const {createWeb05CustodyWorker}=require('./marketplaceWeb05CustodyWorker');
const {createWeb05TrustedExpectedLoader}=require('./marketplaceWeb05TrustedExpectedLoader');
function fail(message){throw new Error(message);}
function createWeb05TransactionalCustodyWorker({enabled=false,db,nextJob,transport,secretKey}={}){
  return Object.freeze({
    async runNext(){
      if(enabled!==true) fail('WEB05_WORKER_DISABLED');
      if(typeof db?.$transaction!=='function'||typeof nextJob!=='function'||
         typeof transport!=='function'||typeof secretKey!=='string') fail('WEB05_WORKER_DEPENDENCIES_REQUIRED');
      // The caller cannot pass job fields or financial evidence; this callback
      // must be an authenticated internal queue with its own job authorization.
      const job=await nextJob();
      if(!job||Object.keys(job).sort().join(',')!=='kind,recordId,tenantId'||
        !['PAYMENT','TRANSFER'].includes(job.kind)||
        !/^[A-Za-z0-9_-]{1,100}$/.test(job.tenantId||'')||
        !/^[A-Za-z0-9_-]{1,100}$/.test(job.recordId||'')) fail('WEB05_WORKER_JOB_INVALID');
      // Distinct LOGIN account must be granted SET ROLE to the NOLOGIN runtime.
      // SET LOCAL is scoped to this transaction and never leaks through pools.
      return db.$transaction(async tx=>{
        if(typeof tx?.$executeRaw!=='function'||typeof tx?.$queryRaw!=='function') fail('WEB05_TRANSACTION_INVALID');
        await tx.$executeRaw`SET LOCAL ROLE storvex_web05_custody_runtime`;
        await assertRestrictedCustodyConnection(tx);
        const worker=createWeb05CustodyWorker({enabled:true,db:tx,
          loadExpected:createWeb05TrustedExpectedLoader(tx),transport,secretKey});
        const result=await worker.run(job);
        if(result?.financialReleaseAuthorized!==false || result?.postingAuthorized!==false ||
           result?.reviewed!==true) fail('WEB05_WORKER_RESULT_REJECTED');
        return result;
      },{maxWait:3000,timeout:10000});
    }
  });
}
module.exports=Object.freeze({createWeb05TransactionalCustodyWorker});
