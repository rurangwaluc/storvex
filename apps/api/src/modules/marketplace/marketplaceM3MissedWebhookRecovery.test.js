'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createM3MissedWebhookRecovery}=require('./marketplaceM3MissedWebhookRecovery');
const REF='svx_test_8af7aa556b6f230447d580a5b08f13c3fbe7645c706e56d2cf7629fa';
const ATT='svx_att_8af7aa556b6f230447d580a5b08f13c3fbe7645c706e56d2cf7629fa';
const TEN='tenant_example';
const TX='10621165';
const env={NODE_ENV:'development',STORVEX_MARKETPLACE_FLW_SANDBOX:'true',
  FLUTTERWAVE_LIVE_ENABLED:'false',STORVEX_M3_MISSED_WEBHOOK_RECOVERY_ENABLED:'true',
  STORVEX_MARKETPLACE_FLW_TEST_SECRET:'FLWSECK_TEST-123456789abcdef'};
const committed={reference:REF,tenantId:TEN,attemptId:ATT,provider:'FLUTTERWAVE',
  countryCode:'RW',currency:'RWF',attemptStatus:'PENDING',intentStatus:'PROCESSING',
  orderStatus:'CONFIRMED',stockReserved:true,policyApproved:true,
  commissionRateBps:300,commissionBaseKind:'ITEM_SUBTOTAL',amount:'125000',
  existingProviderTransactionId:null};
const bound={source:'RESTRICTED_POSTGRES_COMMITTED_ATTEMPT',reference:REF,
  providerTransactionId:TX,tenantId:TEN,recordId:ATT,tenantOwned:true,
  stockReserved:true,financialOperationsEnabled:false,payoutAuthorized:false};
const goodBody={status:'success',data:{id:10621165,tx_ref:REF,status:'successful',
  amount:125000,currency:'RWF',app_fee:4750,merchant_fee:0,
  charged_amount:125000,amount_settled:120250}};
const response=body=>({ok:true,headers:{get:k=>k==='content-type'?'application/json':null},
  text:async()=>JSON.stringify(body)});
function setup(overrides={}) {
 const events=[];
 const deps={env,loadCommitted:async ref=>{events.push('read');return {...committed}},
   fetchImpl:async()=>{events.push('provider');return response(goodBody)},
   bindCommitted:async()=>{events.push('bind');return {...bound}},
   enqueue:async()=>{events.push('queue');return {jobId:'11111111-1111-4111-8111-111111111111',
     state:'PENDING',financialReleaseAuthorized:false}},...overrides};
 return {events,recovery:createM3MissedWebhookRecovery(deps)};
}
test('TEST-only opt-in; no live, posting, or automatic activation',()=>{
 for(const change of [{NODE_ENV:'production'},{FLUTTERWAVE_LIVE_ENABLED:'true'},
   {STORVEX_M3_MISSED_WEBHOOK_RECOVERY_ENABLED:'false'},
   {STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED:'true'},
   {STORVEX_M3_FINANCIAL_RECOVERY_ENABLED:'true'}]){
   assert.throws(()=>setup({env:{...env,...change}}),/SVX_M3_RECOVERY_DISABLED/);
 }
});
test('provider is verified after restricted read and before binding or queueing',async()=>{
 const {events,recovery}=setup();
 const result=await recovery.recover({reference:REF,transactionId:TX});
 assert.deepEqual(events,['read','provider','bind','queue']);
 assert.equal(result.state,'QUEUED');assert.equal(result.providerFeeAmount,'4750');
 assert.equal(result.providerSettlementAmount,'120250');
 assert.equal(result.ledgerPosted,false);assert.equal(result.payoutAuthorized,false);
});
test('untrusted committed order cannot contact provider or bind',async()=>{
 const {events,recovery}=setup({loadCommitted:async()=>{events.push('read');return {...committed,stockReserved:false}}});
 await assert.rejects(recovery.recover({reference:REF,transactionId:TX}),/COMMITTED_ORDER_DENIED/);
 assert.deepEqual(events,['read']);
});
test('missing provider fee evidence fails before binder',async()=>{
 const {events,recovery}=setup({fetchImpl:async()=>{events.push('provider');
    return response({...goodBody,data:{...goodBody.data,app_fee:null}})}});
 await assert.rejects(recovery.recover({reference:REF,transactionId:TX}),/FEE_NOT_RECONCILED/);
 assert.deepEqual(events,['read','provider']);
});
test('provider identity mismatch fails before binder',async()=>{
 const {events,recovery}=setup({fetchImpl:async()=>{events.push('provider');
    return response({...goodBody,data:{...goodBody.data,tx_ref:'other_ref_123456'}})}});
 await assert.rejects(recovery.recover({reference:REF,transactionId:TX}),/SVX_FLW_PAYMENT_MISMATCH/);
 assert.deepEqual(events,['read','provider']);
});
test('refuses immutable binding conflict and never enqueues',async()=>{
 const {events,recovery}=setup({bindCommitted:async()=>{events.push('bind');return null}});
 await assert.rejects(recovery.recover({reference:REF,transactionId:TX}),/BINDING_DENIED/);
 assert.deepEqual(events,['read','provider','bind']);
});
test('invalid queue acknowledgment is never accepted as success',async()=>{
 const {events,recovery}=setup({enqueue:async()=>{events.push('queue');return {state:'DONE',
 jobId:'11111111-1111-4111-8111-111111111111',financialReleaseAuthorized:true}}});
 await assert.rejects(recovery.recover({reference:REF,transactionId:TX}),/QUEUE_NOT_COMMITTED/);
 assert.deepEqual(events,['read','provider','bind','queue']);
});
test('same-id replay remains eligible for idempotent restricted DB queue',async()=>{
 const {events,recovery}=setup({loadCommitted:async()=>{events.push('read');return {
  ...committed,existingProviderTransactionId:TX}}});
 const result=await recovery.recover({reference:REF,transactionId:TX});
 assert.equal(result.state,'QUEUED');assert.deepEqual(events,['read','provider','bind','queue']);
});
test('different-id replay refused before provider request',async()=>{
 const {events,recovery}=setup({loadCommitted:async()=>{events.push('read');return {
   ...committed,existingProviderTransactionId:'12345'}}});
 await assert.rejects(recovery.recover({reference:REF,transactionId:TX}),/COMMITTED_ORDER_DENIED/);
 assert.deepEqual(events,['read']);
});
