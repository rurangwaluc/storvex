"use strict";
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {initiateBuyerTestCheckout}=require('./marketplaceBuyerTestCheckoutCoordinator');
const buyerId='buyer_1',orderId='order_1234567890',reference='reference_1234567890';
const env={NODE_ENV:'development',STORVEX_MARKETPLACE_FLW_SANDBOX:'true',STORVEX_MARKETPLACE_FLW_TEST_SECRET:'FLWSECK_TEST-synthetic',STORVEX_MARKETPLACE_FLW_SANDBOX_MARKETS:'RW',FLUTTERWAVE_LIVE_ENABLED:'false'};
const trusted=()=>({authority:'RESTRICTED_POSTGRES_BUYER_CHECKOUT',durable:true,buyerAuthorized:true,
 sessionRevalidatedUnderLock:true,policySnapshotApproved:true,stockReserved:true,
 financialOperationsEnabled:false,postingAuthorized:false,releaseAuthorized:false,
 buyerId,orderId,tenantId:'tenant1',reference,provider:'FLUTTERWAVE',status:'PENDING',
 countryCode:'RW',currency:'RWF',amount:'125000',collectionMode:'PLATFORM_COLLECTED',
 split:null,subaccounts:null,customer:{email:'buyer@example.test'}});
let calls;
function args(change={}) {calls={db:0,provider:0};return {buyerId,orderId,sessionHandle:'server_session_handle',env,redirectUrl:'https://storvex.rw/marketplace/payment/return',
 reserveRestrictedPendingIntent:async()=>{calls.db++;return trusted();},
 transport:async(url,req)=>{calls.provider++;assert.equal(url,'https://api.flutterwave.com/v3/payments');let body=JSON.parse(req.body);assert.equal(body.amount,125000);assert.equal(body.currency,'RWF');assert.equal(body.tx_ref,reference);assert.equal(body.split,undefined);return {ok:true,json:async()=>({status:'success',data:{link:'https://checkout-v2.dev-flutterwave.com/pay/synthetic'}})};},...change};}
const denied=async (a)=>assert.rejects(()=>initiateBuyerTestCheckout(a),/DENIED|DISABLED|MARKETPLACE_FLW_/);
test('TEST checkout link issued only for durable restricted pending intent',async()=>{const r=await initiateBuyerTestCheckout(args());assert.equal(r.status,'PENDING');assert.equal(r.amount,'125000');assert.equal(r.paymentVerified,false);assert.equal(r.commissionPosted,false);assert.equal(r.payoutAuthorized,false);assert.equal(calls.db,1);assert.equal(calls.provider,1)});
test('rejects invalid session before DB',async()=>{await denied(args({sessionHandle:'x'}));assert.equal(calls.db,0)});
test('disabled mode blocks DB and transport',async()=>{await denied(args({env:{...env,STORVEX_MARKETPLACE_FLW_SANDBOX:'false'}}));assert.equal(calls.db,0);assert.equal(calls.provider,0)});
test('live enabled blocks DB',async()=>{await denied(args({env:{...env,FLUTTERWAVE_LIVE_ENABLED:'true'}}));assert.equal(calls.db,0)});
for(const [name,field,value] of [['no durable persistence','durable',false],['buyer mismatch','buyerId','anotherbuyer'],['order mismatch','orderId','anotherorder'],['unlocked session','sessionRevalidatedUnderLock',false],['unapproved policy','policySnapshotApproved',false],['unreserved stock','stockReserved',false],['posting privilege','postingAuthorized',true],['release privilege','releaseAuthorized',true],['unapproved financial mode','financialOperationsEnabled',true],['wrong currency','currency','USD'],['browser splits','split',{id:'x'}],['unpersisted checkout','authority','BROWSER'],['bad amount','amount','125000.0'],['overflow amount','amount','9007199254740992'],['paid intent','status','SUCCESS']]){
 test(name,async()=>{await denied(args({reserveRestrictedPendingIntent:async()=>{calls.db++;return {...trusted(),[field]:value}}}));assert.equal(calls.provider,0)})
}
test('missing restricted adapter fails before network',async()=>{await denied(args({reserveRestrictedPendingIntent:null}));assert.equal(calls.provider,0)});
test('provider network failure does not mark payment paid',async()=>{await assert.rejects(()=>initiateBuyerTestCheckout(args({transport:async()=>{throw Error('network outage')}})),/network outage/)});
test('fake provider URL rejected',async()=>{await denied(args({transport:async()=>({ok:true,json:async()=>({status:'success',data:{link:'https://fraud.test/pay'}})})}));});
test('provider amount and splits are server-controlled',async()=>{let a=args();a.transport=async(_url,req)=>{let body=JSON.parse(req.body);assert.equal(body.amount,125000);assert.equal(body.split,undefined);assert.equal(body.subaccounts,undefined);return {ok:true,json:async()=>({status:'success',data:{link:'https://checkout-v2.dev-flutterwave.com/pay/synthetic'}})}};await initiateBuyerTestCheckout(a)});
