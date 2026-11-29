'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createWeb05ApprovedFeeExpected}=require('./marketplaceWeb05ApprovedFeeExpected');
const good={kind:'FEE',tenantId:'tenant1',recordId:'tx1',transactionId:'tx1',provider:'FLUTTERWAVE',currency:'RWF',status:'AWAITING_PROVIDER_CHECK',providerTransactionId:'123456',amount:'100000',reference:'marketplace-tx1',policyId:'cp1',commissionRateBps:500,policyStatus:'APPROVED',approvedFeeBearer:'SELLER',feeMeasurement:'VERIFIED_PROVIDER_ACTUAL',ledgerReleaseAuthorized:false};
function setup(obj=good,enabled=true){let calls=0;const db={$queryRaw:async()=>{calls++;return [{expected:obj}];}};return {api:createWeb05ApprovedFeeExpected({enabled,db}),calls:()=>calls};}
const request={kind:'FEE',tenantId:'tenant1',recordId:'tx1'};
test('disabled by default, no database calls',async()=>{const s=setup(good,false);await assert.rejects(s.api.load(request),/WEB05_FEE_POLICY_NOT_AUTHORIZED/);assert.equal(s.calls(),0);});
test('accepts only independently sourced complete seller policy terms',async()=>{const s=setup();const v=await s.api.load(request);assert.equal(v.approvedFeeBearer,'SELLER');assert.equal(v.commissionRateBps,500);assert.equal(v.releaseAuthorized,undefined);assert.equal(s.calls(),1);});
test('bad identity rejected before DB',async()=>{const s=setup();await assert.rejects(s.api.load({...request,tenantId:'x;DROP'}));assert.equal(s.calls(),0);});
test('wrong kind rejected before DB',async()=>{const s=setup();await assert.rejects(s.api.load({...request,kind:'PAYMENT'}));assert.equal(s.calls(),0);});
for(const [label,field,value] of [['buyer bearer','approvedFeeBearer','BUYER'],['platform bearer','approvedFeeBearer','PLATFORM'],['draft','policyStatus','DRAFT'],['wrong commission','commissionRateBps',250],['other tenant','tenantId','tenant2'],['other tx','transactionId','tx2'],['no reference','reference',''],['no amount','amount',null],['fractional','amount','1.5'],['fake provenance','feeMeasurement','ESTIMATED'],['release enabled','ledgerReleaseAuthorized',true]]){
  test('rejects '+label,async()=>{const s=setup({...good,[field]:value});await assert.rejects(s.api.load(request),/WEB05_FEE_POLICY_NOT_AUTHORIZED/);});
}
test('no record fails closed',async()=>{const s=setup(null);await assert.rejects(s.api.load(request),/WEB05_FEE_POLICY_NOT_AUTHORIZED/);});
test('database error propagates, no fallback',async()=>{const s=createWeb05ApprovedFeeExpected({enabled:true,db:{$queryRaw:async()=>{throw Error('permission denied');}}});await assert.rejects(s.load(request),/permission denied/);});
