'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {runM3FinancialWorkerProcess:run}=require('./marketplaceM3FinancialWorkerProcess');
const env={NODE_ENV:'development',STORVEX_MARKETPLACE_FLW_SANDBOX:'true',
 FLUTTERWAVE_LIVE_ENABLED:'false',STORVEX_M3_FINANCIAL_RECOVERY_ENABLED:'true',
 STORVEX_PRIVATE_FINALIZER_ENABLED:'true',STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED:'true'};
test('disabled by default never constructs DB or finalizer',async()=>{
 let created=false;
 await assert.rejects(run({env,createDependencies:()=>{created=true;}}),{code:'SVX_M3_FINANCIAL_PROCESS_DISABLED'});
 assert.equal(created,false);
});
for(const [name,values] of Object.entries({production:{NODE_ENV:'production'},
 live:{FLUTTERWAVE_LIVE_ENABLED:'true'},webhook:{STORVEX_M3_PRIVATE_WEBHOOK_HOST_ENABLED:'true'},
 review:{STORVEX_M3_RECOVERY_ENABLED:'true'},posting:{STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED:'false'}}))
 test('rejects '+name+' before opening DB',async()=>{
  let created=false;
  await assert.rejects(run({enabled:true,postingApproved:true,env:{...env,...values},
   createDependencies:()=>{created=true;}}),{code:'SVX_M3_FINANCIAL_PROCESS_DISABLED'});
  assert.equal(created,false);
 });
test('missing trusted finalizer fails closed and closes DB',async()=>{
 let closed=false;
 await assert.rejects(run({enabled:true,postingApproved:true,env,
 createDependencies:async()=>({queueDb:{$transaction:async()=>{}},close:async()=>{closed=true;}})}),
 {code:'SVX_M3_FINANCIAL_PROCESS_UNTRUSTED_COMPOSITION'});
 assert.equal(closed,true);
});
test('dependency factory failure does not mask original error',async()=>{
 await assert.rejects(run({enabled:true,postingApproved:true,env,
 createDependencies:async()=>{throw Error('DB_UNAVAILABLE');}}),/DB_UNAVAILABLE/);
});
test('invalid bounded batch count rejected before opening DB',async()=>{
 let created=false;
 await assert.rejects(run({enabled:true,postingApproved:true,env,maxJobs:26,
 createDependencies:()=>{created=true;}}),{code:'SVX_M3_FINANCIAL_PROCESS_DEPENDENCIES'});
 assert.equal(created,false);
});
