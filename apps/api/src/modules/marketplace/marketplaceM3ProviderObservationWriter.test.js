'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createHmac}=require('node:crypto');
const {recordFlutterwaveTestSellerObservation:record,SQL}=require('./marketplaceM3ProviderObservationWriter');
const tenantId='tenant_test_123456';
const attemptId='attempt_test_123456';
const reference='reference_test_123456';
const subId='RS_1234567890123456';
const secret='a'.repeat(64);
const env={NODE_ENV:'development',STORVEX_MARKETPLACE_FLW_SANDBOX:'true',FLUTTERWAVE_LIVE_ENABLED:'false',STORVEX_MARKETPLACE_FLW_TEST_SECRET:'FLWSECK_TEST-mocked',STORVEX_SELLER_DESTINATION_HMAC_SECRET:secret};
const fingerprint=(bank,account)=>createHmac('sha256',secret).update(JSON.stringify([bank,account])).digest('hex');
function harness(extra={}){
 const counters={lookup:0,write:0};
 const args={attemptId,reference,tenantId,env,
  loadCandidate:async()=>({source:'RESTRICTED_POSTGRES_TENANT_OWNERSHIP',tenantId,provider:'FLUTTERWAVE',status:'PENDING_VERIFICATION',countryCode:'RW',currency:'RWF',providerSubaccountId:subId,settlementFingerprint:fingerprint('TESTBANK','123456789'),splitCheckoutEnabled:false,payoutEnabled:false}),
  fetchImpl:async()=>{counters.lookup++;return {ok:true,status:200,json:async()=>({status:'success',data:[{subaccount_id:subId,country:'RW',account_bank:'TESTBANK',account_number:'123456789',business_name:'Test seller'}],meta:{page_info:{total_pages:1,current_page:1}}})}},
  runObservationWrite:async({sql,params})=>{counters.write++;assert.equal(sql,SQL);assert.equal(params.length,4);assert.equal(params[0],attemptId);assert.equal(params[1],reference);assert.match(params[2],/^[a-f0-9]{64}$/);assert.match(params[3],/^flw_test_review_[a-f0-9]{40}$/);return [{observation:{tenantId,status:'REVIEW_ONLY',reviewOnly:true,checkoutAuthorized:false,paymentVerified:false,providerBusinessIdentityVerified:false,feePolicyApproved:false,payoutAuthorized:false}}]}
 };
 return {args:{...args,...extra},counters};
}
test('authenticated listing and fingerprint allow durable REVIEW_ONLY record',async()=>{const h=harness();const r=await record(h.args);assert.equal(r.reviewOnly,true);assert.equal(r.checkoutAuthorized,false);assert.equal(h.counters.lookup,1);assert.equal(h.counters.write,1)});
test('production cannot call network or write',async()=>{const h=harness({env:{...env,NODE_ENV:'production'}});await assert.rejects(record(h.args),/M3_PROVIDER_OBSERVATION_UNAVAILABLE/);assert.equal(h.counters.lookup,0);assert.equal(h.counters.write,0)});
test('different tenant cannot call provider or writer',async()=>{const h=harness({loadCandidate:async()=>({...await harness().args.loadCandidate(),tenantId:'other_tenant'})});await assert.rejects(record(h.args),/M3_PROVIDER_OBSERVATION_UNAVAILABLE/);assert.equal(h.counters.lookup,0);assert.equal(h.counters.write,0)});
test('wrong provider bank never writes',async()=>{const h=harness({fetchImpl:async()=>({ok:true,status:200,json:async()=>({status:'success',data:[{subaccount_id:subId,country:'RW',account_bank:'TESTBANK',account_number:'wrong',business_name:'Test seller'}],meta:{page_info:{total_pages:1,current_page:1}}})})});await assert.rejects(record(h.args),/M3_PROVIDER_OBSERVATION_UNAVAILABLE/);assert.equal(h.counters.write,0)});
test('storage cannot elevate review evidence',async()=>{const h=harness({runObservationWrite:async()=>[{observation:{tenantId,status:'VERIFIED',reviewOnly:false,checkoutAuthorized:true,paymentVerified:true,providerBusinessIdentityVerified:true,feePolicyApproved:true,payoutAuthorized:true}}]});await assert.rejects(record(h.args),/M3_PROVIDER_OBSERVATION_UNAVAILABLE/)});
test('database failure fails closed',async()=>{const h=harness({runObservationWrite:async()=>{throw Error('db offline')}});await assert.rejects(record(h.args),/M3_PROVIDER_OBSERVATION_UNAVAILABLE/)});
test('live flag denies before provider',async()=>{const h=harness({env:{...env,FLUTTERWAVE_LIVE_ENABLED:'true'}});await assert.rejects(record(h.args),/M3_PROVIDER_OBSERVATION_UNAVAILABLE/);assert.equal(h.counters.lookup,0)});
