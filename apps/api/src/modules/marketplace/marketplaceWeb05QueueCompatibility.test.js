'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createWeb05PostgresJobQueue}=require('./marketplaceWeb05PostgresJobQueue');

const jobId='12345678-1234-1234-1234-123456789abc';
const leaseToken='a'.repeat(32);

function fixture(result=true) {
  const calls=[];
  const db={$queryRaw:async strings=>{
    const sql=strings.join('?');calls.push(sql);return [{ok:result}];
  }};
  return {calls,queue:createWeb05PostgresJobQueue({enabled:true,db})};
}

test('legacy PAYMENT/TRANSFER ACK continues to use shared WEB-05 completion',async()=>{
  const f=fixture();
  assert.equal(await f.queue.acknowledge({jobId,leaseToken}),true);
  assert.match(f.calls[0],/marketplaceWeb05CompleteVerification/);
  assert.doesNotMatch(f.calls[0],/marketplaceM3CompleteAttemptVerification/);
});

test('pending-attempt ACK uses additive M3 completion',async()=>{
  const f=fixture();
  assert.equal(await f.queue.acknowledgeFinancialAttempt({jobId,leaseToken}),true);
  assert.match(f.calls[0],/marketplaceM3CompleteAttemptVerification/);
});

test('replay or unauthorized completion remains false',async()=>{
  const f=fixture(false);
  assert.equal(await f.queue.acknowledge({jobId,leaseToken}),false);
  assert.equal(await f.queue.acknowledgeFinancialAttempt({jobId,leaseToken}),false);
});

test('malformed job or lease identity is rejected before SQL',async()=>{
  const f=fixture();
  await assert.rejects(f.queue.acknowledge({jobId:'bad',leaseToken}),/WEB05_QUEUE_INVALID_ACK/);
  await assert.rejects(f.queue.acknowledgeFinancialAttempt({jobId,leaseToken:'bad'}),/WEB05_QUEUE_INVALID_ACK/);
  assert.equal(f.calls.length,0);
});
