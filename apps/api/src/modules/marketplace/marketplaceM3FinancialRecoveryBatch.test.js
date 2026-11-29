'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createM3FinancialRecoveryBatch:create}=require('./marketplaceM3FinancialRecoveryBatch');
const env=Object.freeze({NODE_ENV:'development',STORVEX_MARKETPLACE_FLW_SANDBOX:'true',
  FLUTTERWAVE_LIVE_ENABLED:'false',STORVEX_M3_FINANCIAL_RECOVERY_ENABLED:'true',
  STORVEX_PRIVATE_FINALIZER_ENABLED:'true',STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED:'true',
  STORVEX_M3_RECOVERY_ENABLED:'false',STORVEX_M3_PRIVATE_WEBHOOK_HOST_ENABLED:'false'});
const job={jobId:'12345678-1234-1234-1234-123456789abc',kind:'PAYMENT',tenantId:'tenant_1',
  recordId:'attempt_1',leaseToken:'a'.repeat(32)};
function queue({ack=true, count=1}={}) {
  let leased=0;
  const calls=[];
  const tx={
    async $executeRaw(strings){calls.push(strings.join('?'));return 0;},
    async $queryRaw(strings){
      const sql=strings.join('?');calls.push(sql);
      if(sql.includes('FROM pg_catalog.pg_roles'))return [{role:'storvex_web05_custody_runtime',
        can_login:false,is_superuser:false,bypass_rls:false,can_create_role:false,
        can_capture:true,transaction_write:false,settlement_write:false,
        receipt_write:false,transfer_write:false}];
      if(sql.includes('marketplaceWeb05LeaseVerification'))return [{job:leased++<count?job:null}];
      if(sql.includes('marketplaceM3CompleteAttemptVerification'))return [{ok:ack}];
      if(sql.includes('marketplaceWeb05RetryVerification'))return [{ok:true}];
      throw Error('UNEXPECTED_SQL');
    }
  };
  return {calls,$transaction:fn=>fn(tx)};
}
const posted=(disposition='NEW')=>({status:'VERIFIED_POSTED',disposition,
 ledgerEventId:'be08_event_1',paymentIntentStatus:'PAID',financialReleaseAuthorized:false,payoutAuthorized:false});
function start(opts={}) {return create({enabled:true,postingApproved:true,env,queueDb:queue(),
  finalizer:{finalize:async()=>posted()},...opts});}
test('disabled by default; live, production, combined webhook, or unapproved posting denied',()=>{
  assert.throws(()=>create(),{code:'SVX_M3_FINANCIAL_BATCH_DISABLED'});
  for(const patch of [{NODE_ENV:'production'},{FLUTTERWAVE_LIVE_ENABLED:'true'},
    {STORVEX_M3_RECOVERY_ENABLED:'true'}, {STORVEX_M3_PRIVATE_WEBHOOK_HOST_ENABLED:'true'},
    {STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED:'false'}]) {
    assert.throws(()=>start({env:{...env,...patch}}),{code:'SVX_M3_FINANCIAL_BATCH_DISABLED'});
  }
});
test('rejects invalid batch count and missing trusted dependencies',()=>{
  for(const maxJobs of [0,26,1.5])assert.throws(()=>start({maxJobs}),{code:'SVX_M3_FINANCIAL_BATCH_LIMIT'});
  assert.throws(()=>start({finalizer:null}),{code:'SVX_M3_FINANCIAL_HOST_DEPENDENCIES'});
});
test('processes one posted payment then stops on empty queue',async()=>{
  let n=0;const q=queue({count:1});const runner=start({maxJobs:3,queueDb:q,
    finalizer:{finalize:async()=>{n++;return posted();}}});
  assert.deepEqual(await runner.runBatch(),{processed:1,empty:true,financialReleaseAuthorized:false,payoutAuthorized:false});
  assert.equal(n,1);
  assert.equal(q.calls.filter(x=>x.includes('marketplaceM3CompleteAttemptVerification')).length,1);
});
test('ack failure preserves error and retries rather than reporting success',async()=>{
  const q=queue({ack:false});const runner=start({queueDb:q});
  await assert.rejects(runner.runBatch(),{code:'SVX_M3_FINANCIAL_RECOVERY_RETRY_REQUIRED'});
  assert.ok(q.calls.some(x=>x.includes('marketplaceWeb05RetryVerification')));
});
test('untrusted finalization cannot ACK',async()=>{
  const q=queue();const runner=start({queueDb:q,finalizer:{finalize:async()=>({...posted(),paymentIntentStatus:'PROCESSING'})}});
  await assert.rejects(runner.runBatch(),{code:'SVX_M3_FINANCIAL_RECOVERY_RETRY_REQUIRED'});
  assert.equal(q.calls.some(x=>x.includes('marketplaceM3CompleteAttemptVerification')),false);
});
test('concurrent invocation is rejected while processing',async()=>{
  let release;
  const hold=new Promise(resolve=>{release=resolve;});
  const runner=start({finalizer:{finalize:async()=>{await hold;return posted();}}});
  const first=runner.runBatch();
  await assert.rejects(runner.runBatch(),{code:'SVX_M3_FINANCIAL_BATCH_BUSY'});
  release();await first;
});
