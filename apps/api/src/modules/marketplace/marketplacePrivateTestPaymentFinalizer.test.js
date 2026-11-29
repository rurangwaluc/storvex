"use strict";
const {test}=require('node:test');const a=require('node:assert/strict');
const {createPrivateTestPaymentFinalizer}=require('./marketplacePrivateTestPaymentFinalizer');
const env={NODE_ENV:'development',STORVEX_MARKETPLACE_FLW_SANDBOX:'true',FLUTTERWAVE_LIVE_ENABLED:'false'};
const expected={tenantId:'tenant1',attemptId:'attempt1',intentId:'intent1',source:'RESTRICTED_POSTGRES_COMMITTED_CUSTODY',intentStatus:'PROCESSING',attemptStatus:'PENDING',stockReserved:true,policyApproved:true,commissionRateBps:300,commissionBaseKind:'ITEM_SUBTOTAL',approvedFeeBearer:'SELLER',postingAuthorized:false,payoutAuthorized:false,currency:'RWF',amount:'125000',commissionBaseAmount:'100000',commissionPolicyId:'policy1',reference:'reference123456789'};
const verified={provider:'FLUTTERWAVE',reference:expected.reference,amount:'125000',currency:'RWF',providerPaymentVerified:true,providerFeeVerified:true,providerTransactionId:'1234567',providerFeeAmount:'2500',providerSettlementAmount:'122500',financialPostingAuthorized:false,payoutAuthorized:false,ledgerPosted:false,evidenceSource:'FLUTTERWAVE_V3_AUTHENTICATED_GET',
providerPayloadSha256:'a'.repeat(64),
providerVerifiedAt:new Date().toISOString()};
const result={disposition:'NEW',evidencePersisted:true,ledgerPosted:true,journalBalanced:true,paymentIntentStatus:'PAID',financialReleaseAuthorized:false,payoutAuthorized:false,ledgerEventId:'event1'};
function setup(overrides={}){let calls=0;let posted=0;const opts={enabled:true,env,loadExpected:async()=>expected,verifyProvider:async()=>{calls++;return verified;},runRestrictedTransaction:async fn=>fn({restrictedPostingRole:true,finalizeVerifiedBuyerPayment:async req=>{posted++;a.equal(req.commissionAmount,'3000');a.equal(req.sellerPayable,'119500');a.equal(req.providerFeeAmount,'2500');return result;}}),...overrides};return {worker:createPrivateTestPaymentFinalizer(opts),seen:()=>({calls,posted})};}
test('verified TEST charge atomically requests 3% commission and seller borne fee',async()=>{const s=setup();const r=await s.worker.finalize({tenantId:'tenant1',attemptId:'attempt1'});a.equal(r.status,'VERIFIED_POSTED');a.equal(r.paymentIntentStatus,'PAID');a.deepEqual(s.seen(),{calls:1,posted:1});a.equal(r.payoutAuthorized,false)});
test('verified attempt can replay the idempotent atomic finalizer',async()=>{
 const s=setup({loadExpected:async()=>({...expected,intentStatus:'PAID',attemptStatus:'VERIFIED'}),
  runRestrictedTransaction:async fn=>fn({restrictedPostingRole:true,
   finalizeVerifiedBuyerPayment:async()=>({...result,disposition:'DUPLICATE'})})});
 const r=await s.worker.finalize({tenantId:'tenant1',attemptId:'attempt1'});
 a.equal(r.disposition,'DUPLICATE');
});
test('no live mode even when enabled',()=>a.throws(()=>setup({env:{...env,FLUTTERWAVE_LIVE_ENABLED:'true'}})));
test('missing trusted transaction executor rejected',()=>a.throws(()=>setup({runRestrictedTransaction:null})));
test('rejects missing identifiers before provider',async()=>{const s=setup();await a.rejects(s.worker.finalize({tenantId:'bad!',attemptId:'attempt1'}));a.equal(s.seen().calls,0)});
for(const [label,change] of [['missing provider fee',{providerFeeVerified:false}],['mismatched reference',{reference:'wrong'}],['fake paid',{providerPaymentVerified:false}],['fractional fee',{providerFeeAmount:'2500.5'}],['incorrect settlement',{providerSettlementAmount:'125000'}],['financial authority',{financialPostingAuthorized:true}]])test('rejects '+label,async()=>{const s=setup({verifyProvider:async()=>({...verified,...change})});await a.rejects(s.worker.finalize({tenantId:'tenant1',attemptId:'attempt1'}));a.equal(s.seen().posted,0)});
test('rechecks immutable terms in transaction',async()=>{let i=0;const s=setup({loadExpected:async()=>({...expected,reference:++i===1?expected.reference:'changed'})});await a.rejects(s.worker.finalize({tenantId:'tenant1',attemptId:'attempt1'}));});
for(const [label,change] of [['unbalanced',{journalBalanced:false}],['not persisted',{evidencePersisted:false}],['payout permission',{payoutAuthorized:true}],['not posted',{ledgerPosted:false}],['intent still processing',{paymentIntentStatus:'PROCESSING'}]])test('rejects '+label,async()=>{const s=setup({runRestrictedTransaction:async fn=>fn({restrictedPostingRole:true,finalizeVerifiedBuyerPayment:async()=>({...result,...change})})});await a.rejects(s.worker.finalize({tenantId:'tenant1',attemptId:'attempt1'}));});


test('missing provider digest denies before posting',async()=>{
 const s=setup({
  verifyProvider:async()=>({
   ...verified,
   providerPayloadSha256:undefined
  })
 });
 await a.rejects(
  s.worker.finalize({
   tenantId:'tenant1',
   attemptId:'attempt1'
  }),
  {code:'SVX_AUTHENTICATED_PROVIDER_METADATA_REQUIRED'}
 );
 a.equal(s.seen().posted,0);
});

test('stale provider verification denies posting',async()=>{
 const s=setup({
  verifyProvider:async()=>({
   ...verified,
   providerVerifiedAt:new Date(
    Date.now()-2*86400000
   ).toISOString()
  })
 });
 await a.rejects(
  s.worker.finalize({
   tenantId:'tenant1',
   attemptId:'attempt1'
  }),
  {code:'SVX_AUTHENTICATED_PROVIDER_METADATA_REQUIRED'}
 );
 a.equal(s.seen().posted,0);
});

test('unapproved 5 percent finalization denied',async()=>{
 const s=setup({
  loadExpected:async()=>({
   ...expected,
   commissionRateBps:500
  })
 });
 await a.rejects(
  s.worker.finalize({
   tenantId:'tenant1',
   attemptId:'attempt1'
  })
 );
 a.equal(s.seen().calls,0);
 a.equal(s.seen().posted,0);
});
