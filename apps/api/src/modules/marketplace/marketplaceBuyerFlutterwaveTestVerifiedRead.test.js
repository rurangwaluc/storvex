'use strict';
const test=require('node:test'); const assert=require('node:assert/strict');
const {readVerifiedTestCharge:read}=require('./marketplaceBuyerFlutterwaveTestVerifiedRead');
const expected=Object.freeze({source:'RESTRICTED_POSTGRES_COMMITTED_CUSTODY',provider:'FLUTTERWAVE',countryCode:'RW',currency:'RWF',intentStatus:'PROCESSING',attemptStatus:'PENDING',reference:'svx_test_ref_1234',transactionId:'123456',amount:'125000',providerFeeVerified:false,postingAuthorized:false,payoutAuthorized:false,stockReserved:true,policyApproved:true});
const env={NODE_ENV:'development',STORVEX_MARKETPLACE_FLW_SANDBOX:'true',STORVEX_MARKETPLACE_FLW_TEST_SECRET:'FLWSECK_TEST-12345678'};
const data={id:123456,tx_ref:expected.reference,currency:'RWF',status:'successful',amount:125000};
const fetchOk= async (url,options)=>({ok:true,headers:{get:()=> 'application/json'},text:async()=>JSON.stringify({status:'success',data})});
test('authenticated TEST read confirms exact payment but never authorizes posting',async()=>{const r=await read({expected,env,fetchImpl:fetchOk});assert.equal(r.providerPaymentVerified,true);assert.equal(r.financialPostingAuthorized,false);assert.equal(r.providerFeeVerified,false);assert.equal(r.amount,'125000');});
test('PAID intent replay may reverify the same provider transaction',async()=>{const r=await read({expected:{...expected,intentStatus:'PAID',attemptStatus:'VERIFIED'},env,fetchImpl:fetchOk});assert.equal(r.providerPaymentVerified,true);assert.equal(r.financialPostingAuthorized,false);});
test('transport uses fixed verification endpoint and GET only',async()=>{let checked=false;await read({expected,env,fetchImpl:async(url,opts)=>{assert.equal(url,'https://api.flutterwave.com/v3/transactions/123456/verify');assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');checked=true;return fetchOk();}});assert.equal(checked,true)});
for(const [name,change] of Object.entries({reference:{tx_ref:'forged'},amount:{amount:'125001'},currency:{currency:'USD'},status:{status:'pending'},id:{id:456}}))test('rejects provider '+name,async()=>{await assert.rejects(()=>read({expected,env,fetchImpl:async()=>({ok:true,headers:{get:()=> 'application/json'},text:async()=>JSON.stringify({status:'success',data:{...data,...change}})})}),/SVX_FLW_/)});
for(const [name,patch] of Object.entries({prod:{NODE_ENV:'production'},live:{FLUTTERWAVE_LIVE_ENABLED:'true'},off:{STORVEX_MARKETPLACE_FLW_SANDBOX:'false'},key:{STORVEX_MARKETPLACE_FLW_TEST_SECRET:'FLWSECK_LIVE-xxxxx'}}))test('blocks '+name+' without network',async()=>{await assert.rejects(()=>read({expected,env:{...env,...patch},fetchImpl:()=>{throw Error('network called')}}),/SVX_FLW_TEST_ONLY/)});
test('rejects forged DB custody before network',async()=>{await assert.rejects(()=>read({expected:{...expected,source:'REQUEST_BODY'},env,fetchImpl:()=>{throw Error('network called')}}),/SVX_FLW_CUSTODY_REQUIRED/)});
test('fails closed for provider network failure',async()=>{await assert.rejects(()=>read({expected,env,fetchImpl:async()=>{throw Error('down')}}),/SVX_FLW_NETWORK_UNAVAILABLE/)});
test('rejects oversize provider response',async()=>{await assert.rejects(()=>read({expected,env,fetchImpl:async()=>({ok:true,headers:{get:(k)=> k==='content-length'?'131073':'application/json'},text:async()=>''})}),/SVX_FLW_RESPONSE_TOO_LARGE/)});


test('authenticated GET returns exact response digest and server verification time',async()=>{
 const {createHash}=require('node:crypto');
 const raw=JSON.stringify({status:'success',data});
 const before=Date.now();

 const r=await read({
  expected,env,
  fetchImpl:async()=>({
   ok:true,
   headers:{get:()=> 'application/json'},
   text:async()=>raw
  })
 });

 const after=Date.now();
 assert.equal(
  r.providerPayloadSha256,
  createHash('sha256').update(raw,'utf8').digest('hex')
 );
 assert.ok(Number.isFinite(Date.parse(r.providerVerifiedAt)));
 assert.ok(Date.parse(r.providerVerifiedAt)>=before);
 assert.ok(Date.parse(r.providerVerifiedAt)<=after);
 assert.equal(r.financialPostingAuthorized,false);
 assert.equal(r.payoutAuthorized,false);
 assert.equal(r.ledgerPosted,false);
});
