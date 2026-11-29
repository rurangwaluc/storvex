'use strict';
// TEST ONLY: validates known Nigeria-vs-Rwanda seller evidence mismatch.
// No provider requests, payment, database writes, or settlement authorization.
const test = require('node:test');
const assert = require('node:assert/strict');
const {createHmac} = require('node:crypto');
const {reviewFlutterwaveTestSellerSubaccount} = require('./marketplaceSellerSubaccountProviderReview');
const secret='q'.repeat(64);
const tenantId='gizmocean_test_tenant';
const providerSubaccountId='RS_E351DF3B7DBD33E11FC3624DE0BF7691';
const fingerprint=(bank,account)=>createHmac('sha256',secret).update(JSON.stringify([bank,account])).digest('hex');
const env={NODE_ENV:'development',STORVEX_MARKETPLACE_FLW_SANDBOX:'true',FLUTTERWAVE_LIVE_ENABLED:'false',STORVEX_MARKETPLACE_FLW_TEST_SECRET:'FLWSECK_TEST-fixture',STORVEX_SELLER_DESTINATION_HMAC_SECRET:secret};
const candidate={source:'RESTRICTED_POSTGRES_TENANT_OWNERSHIP',tenantId,provider:'FLUTTERWAVE',status:'PENDING_VERIFICATION',countryCode:'RW',currency:'RWF',providerSubaccountId,settlementFingerprint:fingerprint('TEST_BANK','TEST_ACCOUNT'),splitCheckoutEnabled:false,payoutEnabled:false};
const row={subaccount_id:providerSubaccountId,country:'RW',account_bank:'TEST_BANK',account_number:'TEST_ACCOUNT',business_name:'Synthetic Test Seller'};
const response=(data)=>({ok:true,status:200,json:async()=>({status:'success',data,meta:{page_info:{current_page:1,total_pages:1}}})});
const run=(list,override={})=>reviewFlutterwaveTestSellerSubaccount({tenantId,loadCandidate:async()=>candidate,env,fetchImpl:async()=>response(list),...override});
test('NG subaccount cannot serve as RW/RWF seller destination',async()=>{
  await assert.rejects(run([{...row,country:'NG'}]),{code:'SVX_SUBACCOUNT_PROVIDER_MISMATCH'});
});
test('provider listing absent cannot authorize seller',async()=>{
  await assert.rejects(run([]),{code:'SVX_SUBACCOUNT_NOT_UNIQUELY_FOUND'});
});
test('exact RW/RWF synthetic listing remains REVIEW ONLY',async()=>{
  const result=await run([row]);
  assert.equal(result.providerListingMatched,true);
  assert.equal(result.destinationFingerprintMatched,true);
  for(const key of ['providerBusinessIdentityVerified','providerFeeTermsVerified','settlementVerified','splitCheckoutEnabled','postingAuthorized','payoutAuthorized','financialOperationsEnabled'])assert.equal(result[key],false,key);
  assert.equal(result.reviewOnly,true);
});
test('mismatched tenant never contacts provider',async()=>{
  let called=false;
  await assert.rejects(run([row],{loadCandidate:async()=>({...candidate,tenantId:'other_tenant'}),fetchImpl:async()=>{called=true;return response([row]);}}),{code:'SVX_SUBACCOUNT_REVIEW_DENIED'});
  assert.equal(called,false);
});
