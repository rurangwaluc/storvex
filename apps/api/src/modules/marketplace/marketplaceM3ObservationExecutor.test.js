'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const {createHmac}=require('node:crypto');
const {createM3ObservationExecutor}=require('./marketplaceM3ObservationExecutor');
const tenant='tenant_test_123456',attempt='attempt_test_123456',reference='reference_test_123456',sub='RS_1234567890123456',secret='a'.repeat(64);
const fp=createHmac('sha256',secret).update(JSON.stringify(['TESTBANK','123456789'])).digest('hex');
const env={NODE_ENV:'development',STORVEX_MARKETPLACE_FLW_SANDBOX:'true',FLUTTERWAVE_LIVE_ENABLED:'false',STORVEX_M3_OBSERVATION_EXECUTOR_ENABLED:'true',STORVEX_BUYER_CHECKOUT_RESTRICTED_DATABASE_URL:'postgresql://readonly:password@localhost/storvex_m3_accept_1',STORVEX_BUYER_CHECKOUT_RESTRICTED_ROLE:'storvex_marketplace_checkout_test',STORVEX_M3_OBSERVATION_RESTRICTED_DATABASE_URL:'postgresql://observer:password@localhost/storvex_m3_accept_1',STORVEX_M3_OBSERVATION_RESTRICTED_ROLE:'storvex_marketplace_m3_observer_test',DATABASE_URL:'postgresql://app:secret@localhost/storvex_local',STORVEX_MARKETPLACE_FLW_TEST_SECRET:'FLWSECK_TEST-mocked',STORVEX_SELLER_DESTINATION_HMAC_SECRET:secret};
const candidate={source:'RESTRICTED_POSTGRES_TENANT_OWNERSHIP',reviewOnly:true,checkoutAuthorized:false,tenantId:tenant,provider:'FLUTTERWAVE',countryCode:'RW',currency:'RWF',status:'PENDING_VERIFICATION',providerSubaccountId:sub,settlementFingerprint:fp,verificationEvidenceId:null,providerBusinessIdentityVerified:false,settlementVerified:false,splitCheckoutEnabled:false,payoutEnabled:false,financialOperationsEnabled:false};
function setup({envOverride={},invalidProof=false,throwOnWrite=false}={}){
 const calls={read:0,write:0,provider:0,disconnect:0};
 const clientFactory=url=>({$queryRawUnsafe:async(sql,...params)=>{
  const observer=url===env.STORVEX_M3_OBSERVATION_RESTRICTED_DATABASE_URL;
  if(sql.startsWith('SELECT current_user::text'))return [{role:observer?'storvex_marketplace_m3_observer_test':'storvex_marketplace_checkout_test',superuser:false,bypassrls:false,can_verify_write:false,can_journal_write:false,can_change_evidence:invalidProof,can_observe:observer}];
  if(sql.includes('marketplaceBuyerReadSellerSubaccountReview')){calls.read++;assert.deepEqual(params,[attempt,reference]);return [{candidate}];}
  if(sql.includes('marketplaceM3CommitSellerProviderObservation')){calls.write++;if(throwOnWrite)throw Error('db unavailable');return [{observation:{tenantId:tenant,status:'REVIEW_ONLY',reviewOnly:true,checkoutAuthorized:false,paymentVerified:false,providerBusinessIdentityVerified:false,feePolicyApproved:false,payoutAuthorized:false}}];}
  throw Error('UNEXPECTED_SQL');
 },$disconnect:async()=>{calls.disconnect++}});
 const fetchImpl=async()=>{calls.provider++;return {ok:true,status:200,json:async()=>({status:'success',data:[{subaccount_id:sub,country:'RW',account_bank:'TESTBANK',account_number:'123456789',business_name:'Test seller'}],meta:{page_info:{total_pages:1,current_page:1}}})}};
 return {calls,clientFactory,fetchImpl,env:{...env,...envOverride}};
}
test('private worker reads committed attempt, verifies TEST listing and writes REVIEW_ONLY',async()=>{const s=setup();const w=createM3ObservationExecutor(s);const o=await w.observe({attemptId:attempt,reference});assert.equal(o.status,'REVIEW_ONLY');assert.equal(o.checkoutAuthorized,false);assert.deepEqual([s.calls.read,s.calls.provider,s.calls.write,s.calls.disconnect],[1,1,1,2]);});
test('disabled by default before database or network',()=>{const s=setup({envOverride:{STORVEX_M3_OBSERVATION_EXECUTOR_ENABLED:'false'}});assert.throws(()=>createM3ObservationExecutor(s),/M3_OBSERVATION_EXECUTOR_UNAVAILABLE/);assert.equal(s.calls.provider,0)});
test('production cannot construct executor',()=>{const s=setup({envOverride:{NODE_ENV:'production'}});assert.throws(()=>createM3ObservationExecutor(s));});
test('unsafe shared DB URL rejected',()=>{const s=setup({envOverride:{STORVEX_M3_OBSERVATION_RESTRICTED_DATABASE_URL:env.DATABASE_URL}});assert.throws(()=>createM3ObservationExecutor(s));});
test('write-capable identity rejected before provider and write',async()=>{const s=setup({invalidProof:true});const w=createM3ObservationExecutor(s);await assert.rejects(w.observe({attemptId:attempt,reference}),/M3_OBSERVATION_EXECUTOR_UNAVAILABLE/);assert.equal(s.calls.provider,0);assert.equal(s.calls.write,0);});
test('failed storage cannot report success',async()=>{const s=setup({throwOnWrite:true});const w=createM3ObservationExecutor(s);await assert.rejects(w.observe({attemptId:attempt,reference}));assert.equal(s.calls.write,1);});
test('reject malformed attempt before DB',async()=>{const s=setup();const w=createM3ObservationExecutor(s);await assert.rejects(w.observe({attemptId:'x',reference}));assert.equal(s.calls.read,0);});
