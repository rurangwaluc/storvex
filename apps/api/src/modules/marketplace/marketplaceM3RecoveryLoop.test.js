'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createM3RecoveryLoop}=require('./marketplaceM3RecoveryLoop');
const env={NODE_ENV:'development',STORVEX_MARKETPLACE_FLW_SANDBOX:'true',
 FLUTTERWAVE_LIVE_ENABLED:'false',STORVEX_M3_RECOVERY_ENABLED:'true',
 STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED:'false'};
function harness(processOnce=async()=>({processed:false,financialReleaseAuthorized:false})){
 let callback,cleared=false;
 const loop=createM3RecoveryLoop({enabled:true,env,processOnce,intervalMs:1000,
  setTimer:fn=>(callback=fn,{unref(){}}),clearTimer:()=>{cleared=true;}});
 return {loop,run:()=>callback(),get cleared(){return cleared}};
}
test('disabled/live/posting modes fail closed',()=>{
 for(const patch of [{NODE_ENV:'production'},{FLUTTERWAVE_LIVE_ENABLED:'true'},
   {STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED:'true'}])
  assert.throws(()=>createM3RecoveryLoop({enabled:true,env:{...env,...patch},processOnce:async()=>{}}));
});
test('runs one trusted private job per tick and stops cleanly',async()=>{
 let calls=0;const h=harness(async()=>{calls++;return {processed:true,financialReleaseAuthorized:false}});
 h.loop.start();await h.run();assert.equal(calls,1);await h.loop.stop();assert.equal(h.cleared,true);
});
test('worker failure is reported and later ticks remain scheduled',async()=>{
 let errors=0;let callback;
 const loop=createM3RecoveryLoop({enabled:true,env,intervalMs:1000,
  processOnce:async()=>{throw Object.assign(new Error('retry'),{code:'RETRY'});},
  onError:()=>{errors++;},setTimer:fn=>(callback=fn,{unref(){}}),clearTimer:()=>{}});
 loop.start();await callback();assert.equal(errors,1);await loop.stop();
});
test('untrusted release result is never accepted',async()=>{
 let errors=0;const h={};
 const loop=createM3RecoveryLoop({enabled:true,env,intervalMs:1000,
  processOnce:async()=>({processed:true,financialReleaseAuthorized:true}),
  onError:e=>{if(e.code==='SVX_M3_RECOVERY_LOOP_UNTRUSTED_RESULT')errors++;},
  setTimer:fn=>(h.callback=fn,{unref(){}}),clearTimer:()=>{}});
 loop.start();await h.callback();assert.equal(errors,1);await loop.stop();
});
