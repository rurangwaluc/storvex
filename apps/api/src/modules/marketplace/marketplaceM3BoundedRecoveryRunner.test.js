'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createM3BoundedRecoveryRunner:create}=require('./marketplaceM3BoundedRecoveryRunner');
const env={NODE_ENV:'development',STORVEX_MARKETPLACE_FLW_SANDBOX:'true',FLUTTERWAVE_LIVE_ENABLED:'false',STORVEX_M3_RECOVERY_ENABLED:'true'};
const ready={processed:true,financialReleaseAuthorized:false};
const empty={processed:false,financialReleaseAuthorized:false};
const opts={enabled:true,env,maxJobs:2};
test('disabled by default and without explicit operator activation',()=>{
 assert.throws(()=>create({bridge:{processOnce:async()=>empty}}),/DISABLED/);
 assert.throws(()=>create({...opts,env:{...env,STORVEX_M3_RECOVERY_ENABLED:'false'},bridge:{processOnce:async()=>empty}}),/DISABLED/);
});
test('fails closed for live and private posting modes',()=>{
 assert.throws(()=>create({...opts,env:{...env,FLUTTERWAVE_LIVE_ENABLED:'true'},bridge:{processOnce:async()=>empty}}),/DISABLED/);
 assert.throws(()=>create({...opts,env:{...env,STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED:'true'},bridge:{processOnce:async()=>empty}}),/DISABLED/);
});
test('rejects missing worker and unbounded workload',()=>{
 assert.throws(()=>create(opts),/DEPENDENCIES/);
 assert.throws(()=>create({...opts,maxJobs:500,bridge:{processOnce:async()=>empty}}),/DEPENDENCIES/);
});
test('empty queue has no work',async()=>{
 const r=await create({...opts,bridge:{processOnce:async()=>empty}}).runBatch();
 assert.equal(r.reviewed,0);assert.equal(r.empty,true);assert.equal(r.postingAuthorized,false);
});
test('bounded worker reviews two and never authorizes payout',async()=>{
 let count=0;
 const r=await create({...opts,bridge:{processOnce:async()=>{count++;return ready;}}}).runBatch();
 assert.equal(count,2);assert.equal(r.reviewed,2);assert.equal(r.payoutAuthorized,false);
});
test('stops when queue empties',async()=>{
 let count=0;
 const r=await create({...opts,maxJobs:10,bridge:{processOnce:async()=>++count===1?ready:empty}}).runBatch();
 assert.equal(count,2);assert.equal(r.reviewed,1);assert.equal(r.empty,true);
});
test('rejects untrusted worker outcome and does not continue',async()=>{
 let count=0;
 const worker={processOnce:async()=>{count++;return {processed:true,financialReleaseAuthorized:true};}};
 await assert.rejects(create({...opts,bridge:worker}).runBatch(),/UNTRUSTED_RESULT/);
 assert.equal(count,1);
});
test('rejects attempts to claim posting or payouts',async()=>{
 for(const field of ['postingAuthorized','payoutAuthorized']){
   await assert.rejects(create({...opts,bridge:{processOnce:async()=>({...ready,[field]:true})}}).runBatch(),/UNTRUSTED_RESULT/);
 }
});
test('only one invocation active at a time',async()=>{
 let unblock;let enter;
 const started=new Promise(resolve=>{enter=resolve;});
 const blocker=new Promise(resolve=>{unblock=resolve;});
 const runner=create({...opts,maxJobs:1,bridge:{processOnce:async()=>{enter();await blocker;return ready;}}});
 const first=runner.runBatch();await started;
 await assert.rejects(runner.runBatch(),/BUSY/);unblock();await first;
});
test('bridge errors are propagated and runner resets',async()=>{
 let failed=true;
 const runner=create({...opts,maxJobs:1,bridge:{processOnce:async()=>{if(failed){failed=false;throw Error('PROVIDER_RETRY');}return ready;}}});
 await assert.rejects(runner.runBatch(),/PROVIDER_RETRY/);
 assert.equal((await runner.runBatch()).reviewed,1);
});
