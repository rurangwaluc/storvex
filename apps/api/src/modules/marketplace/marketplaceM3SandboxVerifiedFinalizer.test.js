'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createM3SandboxVerifiedFinalizer:create}=require('./marketplaceM3SandboxVerifiedFinalizer');
const env={NODE_ENV:'development',STORVEX_MARKETPLACE_FLW_SANDBOX:'true',FLUTTERWAVE_LIVE_ENABLED:'false',STORVEX_PRIVATE_FINALIZER_ENABLED:'true',STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED:'true',STORVEX_MARKETPLACE_FLW_TEST_SECRET:'FLWSECK_TEST-placeholder123'};
const args={enabled:true,postingApproved:true,env,connect:async()=>{throw Error('DB should not connect')},expectedRole:'storvex_marketplace_financial_executor',loadExpected:async()=>null,fetchImpl:async()=>{throw Error('No network expected')}};
test('disabled by default, without database or network',()=>assert.throws(()=>create(),/SVX_M3_PRIVATE_SANDBOX_DISABLED/));
for(const [name,patch] of Object.entries({live:{FLUTTERWAVE_LIVE_ENABLED:'true'},production:{NODE_ENV:'production'},sandboxOff:{STORVEX_MARKETPLACE_FLW_SANDBOX:'false'},postingOff:{STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED:'false'},finalizerOff:{STORVEX_PRIVATE_FINALIZER_ENABLED:'false'}}))test('fails closed '+name,()=>assert.throws(()=>create({...args,env:{...env,...patch}}),/SVX_M3_PRIVATE_SANDBOX_DISABLED/));
test('requires explicit independent posting approval',()=>assert.throws(()=>create({...args,postingApproved:false}),/SVX_M3_PRIVATE_SANDBOX_DISABLED/));
test('requires trusted provider transport',()=>assert.throws(()=>create({...args,fetchImpl:undefined}),/SVX_M3_TRUSTED_DEPENDENCIES_REQUIRED/));
test('requires test secret',()=>assert.throws(()=>create({...args,env:{...env,STORVEX_MARKETPLACE_FLW_TEST_SECRET:'FLWSECK-LIVE'}}),/SVX_M3_TRUSTED_DEPENDENCIES_REQUIRED/));
test('private composition exists, denied custody does not call provider/database',async()=>{
  const runner=create(args);
  await assert.rejects(runner.finalize({tenantId:'synthetic_tenant',attemptId:'synthetic_attempt'}),/SVX_FINALIZATION_DENIED/);
});
