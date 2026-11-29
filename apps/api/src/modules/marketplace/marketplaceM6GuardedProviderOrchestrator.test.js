'use strict';
const {test}=require('node:test');const a=require('node:assert/strict');
const {initiateGuardedM6Checkout:run}=require('./marketplaceM6GuardedProviderOrchestrator');
const tenant='27f6b58b-6b89-4aa4-a68e-fa7b21bec8de';const reference='svx_live_m6_guarded_0000001';
const url='https://checkout.flutterwave.com/v3/hosted/pay/flwlnk-fixture';
const env={NODE_ENV:'production',STORVEX_M6_LIVE_PILOT_ENABLED:'true',FLUTTERWAVE_LIVE_ENABLED:'true',STORVEX_M6_LIVE_PILOT_TENANT_ID:tenant,STORVEX_MARKETPLACE_FLW_LIVE_SECRET:'FLWSECK-fixture_not_a_real_key'};
const approval={source:'RESTRICTED_SERVER_DB_TRANSACTION',tenantId:tenant,orderId:'fbc021f9-eedc-4d52-a411-afb94ebda3b3',intentId:'svx_int_m6_guarded_00001',attemptId:'svx_att_m6_guarded_00001',reference,committed:true,restrictedReaderVerified:true,ownerAuthorized:true,tenantActive:true,providerAccountApproved:true,webhookReady:true,recoveryReady:true,idempotencyReserved:true,checkoutReviewApproved:true,providerCheckoutAuthorized:true,policyApproved:true,commissionRateBps:300,commissionBaseKind:'ITEM_SUBTOTAL',sellerBearsProviderFee:true,currency:'RWF',countryCode:'RW',paymentVerified:false,payoutAuthorized:false,autoSettlementAuthorized:false,financialReleaseAuthorized:false,amount:'1000',splitInstruction:null,subaccounts:null,customer:{email:'test@example.invalid'}};
function fixture({approvalPatch={},claimPatch={},confirmPatch={},transport,envPatch={}}={}){
 const calls=[];const auth={...approval,...approvalPatch};
 const key={tenantId:tenant,orderId:approval.orderId,intentId:approval.intentId,attemptId:approval.attemptId,reference};
 const store={claim:async k=>{calls.push('claim');return {...key,committed:true,state:'CLAIMED',firstClaim:true,...claimPatch}},
  confirm:async k=>{calls.push('confirm');return {...key,committed:true,state:'READY',checkoutUrl:k.checkoutUrl,...confirmPatch}},
  quarantine:async()=>{calls.push('quarantine');return {committed:true}}};
 const input={env:{...env,...envPatch},reference,loadAuthorization:async()=>{calls.push('load');return auth},store,
  transport:transport|| (async()=>{calls.push('provider');return {ok:true,json:async()=>({status:'success',data:{link:url}})}})};
 return {input,calls,store};
}
test('committed claim precedes provider; confirmed URL precedes result',async()=>{const f=fixture();const r=await run(f.input);a.equal(r.checkoutUrl,url);a.equal(r.paymentVerified,false);a.equal(r.postingAuthorized,false);a.deepEqual(f.calls,['load','claim','provider','confirm'])});
test('saved READY replay makes no provider call',async()=>{const f=fixture({claimPatch:{state:'READY',firstClaim:false,checkoutUrl:url}});const r=await run(f.input);a.equal(r.reused,true);a.deepEqual(f.calls,['load','claim'])});
for(const state of ['IN_FLIGHT','QUARANTINED'])test(`${state} cannot retry provider`,async()=>{const f=fixture({claimPatch:{state,firstClaim:false}});await a.rejects(run(f.input),/RECONCILIATION_REQUIRED/);a.deepEqual(f.calls,['load','claim'])});
for(const patch of [{committed:false},{restrictedReaderVerified:false},{providerCheckoutAuthorized:false},{idempotencyReserved:false},{reference:'other'},{commissionRateBps:500},{ownerAuthorized:false},{providerAccountApproved:false}])test(`missing approval blocked ${JSON.stringify(patch)}`,async()=>{const f=fixture({approvalPatch:patch});await a.rejects(run(f.input),/M6_(PROVIDER|LIVE)_/);a.deepEqual(f.calls,['load'])});
test('LIVE flags must be independently approved',async()=>{const f=fixture({envPatch:{FLUTTERWAVE_LIVE_ENABLED:'false'}});await a.rejects(run(f.input),/M6_LIVE_PILOT_DISABLED/);a.deepEqual(f.calls,['load'])});
test('provider failure quarantines; does not return URL',async()=>{const f=fixture({transport:async()=>{f.calls.push('provider');throw Error('timeout')}});await a.rejects(run(f.input),/RECONCILIATION_REQUIRED/);a.deepEqual(f.calls,['load','claim','provider','quarantine'])});
test('bad provider response quarantines',async()=>{const f=fixture({transport:async()=>({ok:true,json:async()=>({status:'success',data:{link:'https://example.com'}})})});await a.rejects(run(f.input),/RECONCILIATION_REQUIRED/);a.deepEqual(f.calls,['load','claim','quarantine'])});
test('confirm failure quarantines',async()=>{const f=fixture();f.input.store.confirm=async()=>{f.calls.push('confirm');throw Error('DB offline')};await a.rejects(run(f.input),/RECONCILIATION_REQUIRED/);a.deepEqual(f.calls,['load','claim','provider','confirm','quarantine'])});
test('quarantine failure remains closed',async()=>{const f=fixture({transport:async()=>{throw Error('timeout')}});f.input.store.quarantine=async()=>{throw Error('db offline')};await a.rejects(run(f.input),/QUARANTINE_FAILED/)});
test('mismatched claim blocks provider',async()=>{const f=fixture({claimPatch:{tenantId:'other'}});await a.rejects(run(f.input),/CLAIM_INVALID/);a.deepEqual(f.calls,['load','claim'])});
test('mismatched confirm blocks URL return',async()=>{const f=fixture({confirmPatch:{reference:'other'}});await a.rejects(run(f.input),/CONFIRM_INVALID/);a.deepEqual(f.calls,['load','claim','provider','confirm','quarantine'])});
test('invalid saved URL rejected without provider',async()=>{const f=fixture({claimPatch:{state:'READY',firstClaim:false,checkoutUrl:'https://example.org/steal'}});await a.rejects(run(f.input),/SAVED_URL_INVALID/);a.deepEqual(f.calls,['load','claim'])});
test('no trust loader or store stops before network',async()=>{await a.rejects(run({env,reference}),/CUSTODY_DENIED/)});
