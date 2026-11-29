'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createM3PaymentFinalizationRecovery:create}=require('./marketplaceM3PaymentFinalizationRecovery');

const env={NODE_ENV:'development',STORVEX_MARKETPLACE_FLW_SANDBOX:'true',
  FLUTTERWAVE_LIVE_ENABLED:'false',STORVEX_PRIVATE_FINALIZER_ENABLED:'true',
  STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED:'true',
  STORVEX_M3_FINANCIAL_RECOVERY_ENABLED:'true'};
const task={jobId:'12345678-1234-1234-1234-123456789abc',leaseToken:'a'.repeat(32),
  tenantId:'tenant_1',recordId:'attempt_1',kind:'PAYMENT'};
const posted={status:'VERIFIED_POSTED',disposition:'NEW',ledgerEventId:'be08_verified_1',
  paymentIntentStatus:'PAID',
  financialReleaseAuthorized:false,payoutAuthorized:false};

test('posted ledger without PAID intent is retried and never acknowledged',async()=>{
  const {worker,calls}=setup({finalizer:{finalize:async()=>({...posted,paymentIntentStatus:'PROCESSING'})}});
  await assert.rejects(worker.processOne(),{code:'SVX_M3_FINANCIAL_RECOVERY_RETRY_REQUIRED'});
  assert.deepEqual(calls.map(x=>Array.isArray(x)?x[0]:x),['lease','retry']);
});

function setup(patch={}) {
  const calls=[];
  const options={enabled:true,postingApproved:true,env,
    lease:async()=>{calls.push('lease');return task;},
    finalizer:{finalize:async ids=>{calls.push(['finalize',ids]);return posted;}},
    complete:async (...args)=>{calls.push(['complete',args]);return true;},
    retry:async (...args)=>{calls.push(['retry',args]);return true;},...patch};
  return {worker:create(options),calls};
}

test('disabled by default',()=>assert.throws(()=>create(),/DISABLED/));
for(const [name,patch] of Object.entries({live:{FLUTTERWAVE_LIVE_ENABLED:'true'},
  production:{NODE_ENV:'production'},posting:{STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED:'false'},
  recovery:{STORVEX_M3_FINANCIAL_RECOVERY_ENABLED:'false'}})) {
  test('fails closed: '+name,()=>assert.throws(()=>create({enabled:true,postingApproved:true,
    env:{...env,...patch},lease:async()=>null,finalizer:{finalize:async()=>posted},
    complete:async()=>true,retry:async()=>true}),/DISABLED/));
}
test('empty queue performs no finalization',async()=>{
  const {worker,calls}=setup({lease:async()=>null});
  const result=await worker.processOne();
  assert.equal(result.processed,false);assert.deepEqual(calls,[]);
});
test('acknowledges only after atomic finalizer success',async()=>{
  const {worker,calls}=setup();const result=await worker.processOne();
  assert.equal(result.processed,true);assert.equal(result.disposition,'NEW');
  assert.equal(result.paymentIntentStatus,'PAID');
  assert.deepEqual(calls.map(x=>Array.isArray(x)?x[0]:x),['lease','finalize','complete']);
  assert.deepEqual(calls[1][1],{tenantId:'tenant_1',attemptId:'attempt_1'});
});
test('idempotent replay may be acknowledged',async()=>{
  const {worker}=setup({finalizer:{finalize:async()=>({...posted,disposition:'DUPLICATE'})}});
  assert.equal((await worker.processOne()).disposition,'DUPLICATE');
});
test('failed or untrusted posting is retried and never acknowledged',async()=>{
  const {worker,calls}=setup({finalizer:{finalize:async()=>({...posted,payoutAuthorized:true})}});
  await assert.rejects(worker.processOne(),e=>e.code==='SVX_M3_FINANCIAL_RECOVERY_RETRY_REQUIRED'&&e.retryScheduled===true);
  assert.deepEqual(calls.map(x=>Array.isArray(x)?x[0]:x),['lease','retry']);
});
test('ack failure schedules replay of the idempotent finalizer',async()=>{
  const {worker,calls}=setup({complete:async()=>{calls.push(['complete']);return false;}});
  await assert.rejects(worker.processOne(),{code:'SVX_M3_FINANCIAL_RECOVERY_RETRY_REQUIRED'});
  assert.deepEqual(calls.map(x=>Array.isArray(x)?x[0]:x),['lease','finalize','complete','retry']);
});
