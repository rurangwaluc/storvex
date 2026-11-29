'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createM3DurablePaymentRecovery}=require('./marketplaceM3DurablePaymentRecovery');
const env={NODE_ENV:'development',STORVEX_MARKETPLACE_FLW_SANDBOX:'true',FLUTTERWAVE_LIVE_ENABLED:'false'};
const task=Object.freeze({jobId:'a4d0d043-47e3-4de4-906d-bec874ffdbbf',leaseToken:'a'.repeat(32),tenantId:'tenant_a',recordId:'verified_a',kind:'PAYMENT'});
function deps(extra={}) {
  const calls=[];
  return {calls,opts:{enabled:true,env,
    lease:async()=>{calls.push('lease');return task;},
    verifyAndCommitCustody:async key=>{calls.push('verify');return {tenantId:key.tenantId,recordId:key.recordId,custodyCommitted:true,disposition:'NEW',postingAuthorized:false,payoutAuthorized:false};},
    complete:async()=>{calls.push('complete');return true;},
    retry:async()=>{calls.push('retry');return true;},...extra}};
}
test('disabled by default and when live or posting active',()=>{
  assert.throws(()=>createM3DurablePaymentRecovery({env}),/SVX_M3_RECOVERY_DISABLED/);
  assert.throws(()=>createM3DurablePaymentRecovery({...deps().opts,env:{...env,FLUTTERWAVE_LIVE_ENABLED:'true'}}),/DISABLED/);
  assert.throws(()=>createM3DurablePaymentRecovery({...deps().opts,env:{...env,STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED:'true'}}),/DISABLED/);
});
test('requires explicit restricted dependency functions',()=>{
  assert.throws(()=>createM3DurablePaymentRecovery({enabled:true,env}),/DEPENDENCIES/);
});
test('empty lease produces no provider calls',async()=>{
  const {opts,calls}=deps({lease:async()=>null});
  assert.equal((await createM3DurablePaymentRecovery(opts).processOne()).state,'EMPTY');
  assert.deepEqual(calls,[]);
});
test('verified committed custody then SQL completion: no financial posting',async()=>{
  const {opts,calls}=deps();
  const result=await createM3DurablePaymentRecovery(opts).processOne();
  assert.deepEqual(calls,['lease','verify','complete']);
  assert.equal(result.state,'DONE');
  assert.equal(result.postingAuthorized,false);
  assert.equal(result.payoutAuthorized,false);
});
test('invalid task never calls provider, completion or retry',async()=>{
  const {opts,calls}=deps({lease:async()=>({...task,kind:'TRANSFER'})});
  await assert.rejects(createM3DurablePaymentRecovery(opts).processOne(),/INVALID_LEASE/);
  assert.deepEqual(calls,[]);
});
test('failed provider validation retries, never completes',async()=>{
  const {opts,calls}=deps({verifyAndCommitCustody:async()=>{calls.push('provider-failed');throw Error('network');}});
  await assert.rejects(createM3DurablePaymentRecovery(opts).processOne(),e=>e.code==='SVX_M3_RECOVERY_RETRY_REQUIRED'&&e.retryScheduled===true);
  assert.deepEqual(calls,['lease','provider-failed','retry']);
});
test('uncommitted or mismatched custody never completes',async()=>{
  const {opts,calls}=deps({verifyAndCommitCustody:async()=>{calls.push('invalid-custody');return {custodyCommitted:true,tenantId:'other',recordId:task.recordId,disposition:'NEW',postingAuthorized:false,payoutAuthorized:false};}});
  await assert.rejects(createM3DurablePaymentRecovery(opts).processOne(),/RETRY_REQUIRED/);
  assert.deepEqual(calls,['lease','invalid-custody','retry']);
});
test('SQL refuses completion without durable custody; retry triggered',async()=>{
  const {opts,calls}=deps({complete:async()=>{calls.push('complete-denied');return false;}});
  await assert.rejects(createM3DurablePaymentRecovery(opts).processOne(),e=>e.causeCode==='SVX_M3_RECOVERY_SQL_COMPLETION_DENIED');
  assert.deepEqual(calls,['lease','verify','complete-denied','retry']);
});
test('failed retry never falsely reports durable recovery',async()=>{
  const {opts}=deps({complete:async()=>false,retry:async()=>false});
  await assert.rejects(createM3DurablePaymentRecovery(opts).processOne(),e=>e.retryScheduled===false);
});
