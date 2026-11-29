"use strict";
/* WEB-05 queue-to-worker coordinator. Not a scheduler, route, producer or payment
 * authority. No live execution until explicitly enabled by a trusted host.
 * The dedicated connection must be NOINHERIT, with SET ROLE scoped to each
 * transaction. Never pass a browser callback as a dependency.
 */
const { createWeb05PostgresJobQueue } = require('./marketplaceWeb05PostgresJobQueue');
const { createWeb05TransactionalCustodyWorker } = require('./marketplaceWeb05TransactionalCustodyWorker');
const { assertRestrictedCustodyConnection } = require('./marketplaceWeb05IsolatedWorker');
const ID=/^[A-Za-z0-9_-]{1,100}$/;
function reject(code){throw Object.assign(new Error(code),{code});}
function createWeb05VerificationExecutor({enabled=false,db,transport,secretKey}={}) {
  let busy=false;
  async function restricted(action) {
    return db.$transaction(async tx=>{
      if(typeof tx?.$executeRaw!=='function'||typeof tx?.$queryRaw!=='function')reject('WEB05_INVALID_TX');
      await tx.$executeRaw`SET LOCAL ROLE storvex_web05_custody_runtime`;
      await assertRestrictedCustodyConnection(tx);
      return action(createWeb05PostgresJobQueue({enabled:true,db:tx}));
    },{maxWait:3000,timeout:10000});
  }
  return Object.freeze({
    async runOnce(){
      if(enabled!==true)reject('WEB05_EXECUTOR_DISABLED');
      if(busy)reject('WEB05_EXECUTOR_BUSY');
      if(typeof db?.$transaction!=='function'||typeof transport!=='function'||
        typeof secretKey!=='string'||!secretKey.trim())reject('WEB05_EXECUTOR_DEPS');
      busy=true;
      let lease=null;
      try {
        // A lease is committed before the provider GET starts. It remains
        // recoverable by lease expiry if the process dies.
        lease=await restricted(q=>q.nextJob());
        if(lease===null)return Object.freeze({processed:false,financialReleaseAuthorized:false});
        if(!ID.test(lease.tenantId)||!ID.test(lease.recordId))reject('WEB05_LEASE_INVALID');
        const worker=createWeb05TransactionalCustodyWorker({
          enabled:true,db,
          nextJob:async()=>Object.freeze({kind:lease.kind,tenantId:lease.tenantId,recordId:lease.recordId}),
          transport,secretKey
        });
        const result=await worker.runNext();
        if(result?.reviewed!==true||result.financialReleaseAuthorized!==false||
           result.postingAuthorized!==false||!['NEW','DUPLICATE'].includes(result.disposition))
           reject('WEB05_REVIEW_NOT_TRUSTED');
        const acknowledged=await restricted(q=>q.acknowledge({jobId:lease.jobId,leaseToken:lease.leaseToken}));
        if(acknowledged!==true)reject('WEB05_ACK_NOT_CONFIRMED');
        return Object.freeze({processed:true,financialReleaseAuthorized:false});
      }catch(error){
        if(lease!==null){
          try{await restricted(q=>q.retry({jobId:lease.jobId,leaseToken:lease.leaseToken}));}
          catch{/* original error remains authoritative; lease expiry is recovery */}
        }
        throw error;
      }finally{busy=false;}
    }
  });
}
module.exports=Object.freeze({createWeb05VerificationExecutor});
