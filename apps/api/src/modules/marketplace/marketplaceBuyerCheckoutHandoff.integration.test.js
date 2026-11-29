'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const {buildBuyerCheckoutHandler}=require('./marketplaceBuyerCheckoutRuntime');
const env=Object.freeze({NODE_ENV:'development',STORVEX_MARKETPLACE_FLW_SANDBOX:'true',STORVEX_BUYER_TEST_CHECKOUT_HTTP_ENABLED:'true',FLUTTERWAVE_LIVE_ENABLED:'false',STORVEX_MARKETPLACE_FLW_TEST_SECRET:'FLWSECK_TEST-mocked',STORVEX_BUYER_CHECKOUT_RESTRICTED_DATABASE_URL:'postgresql://test:test@127.0.0.1/storvex_local',STORVEX_BUYER_CHECKOUT_RESTRICTED_ROLE:'checkout_login_test',STORVEX_BUYER_CHECKOUT_CUSTODY_HMAC_SECRET:'a'.repeat(64)});
const request=()=>({marketplaceCustomer:{id:'buyer_1'},marketplaceCustomerSession:{id:'session_123456789',customerId:'buyer_1',isRevoked:false,expiresAt:new Date(Date.now()+60000).toISOString()},params:{orderId:'order_1'},body:{}});
const response=()=>({status(c){this.code=c;return this},json(b){this.body=b;return this}});
const proof=[{role:'checkout_login_test',superuser:false,bypassrls:false,can_verify_write:false,can_journal_write:false}];
const url='https://checkout-v2.dev-flutterwave.com/pay/integration-test';
function harness({claimState='CLAIMED',disabled=false,confirmFails=false}={}){
 let saved=null,claimed=false;const calls=[];let provider=0;
 const clientFactory=()=>({$queryRawUnsafe:async(sql,...params)=>{
  calls.push(sql);
  if(params.length===0)return proof;
  if(sql.includes('ReserveTestAttemptReview'))return [{custody:{intentId:params[0],attemptId:params[1],reference:params[2],provider:'FLUTTERWAVE',buyerId:params[3],orderId:params[5],tenantId:'tenant_1',amount:'125000',currency:'RWF',status:'PENDING',intentStatus:'PROCESSING',countryCode:'RW',authority:'RESTRICTED_POSTGRES_BUYER_CHECKOUT',durable:true,buyerAuthorized:true,sessionRevalidatedUnderLock:true,policySnapshotApproved:true,stockReserved:true,financialOperationsEnabled:false,collectionMode:'PLATFORM_COLLECTED',split:null,subaccounts:null,customer:{email:'buyer@example.test'},checkoutAuthorized:true,paymentVerified:false,ledgerPosted:false,postingAuthorized:false,releaseAuthorized:false,payoutAuthorized:false}}];
  if(sql.includes('CheckoutClaim')){const first=!claimed;claimed=true;return [{result:{committed:true,tenantId:params[0],attemptId:params[2],reference:params[3],state:saved?'READY':first?claimState:'IN_FLIGHT',firstClaim:first,checkoutUrl:saved}}];}
  if(sql.includes('CheckoutConfirm')){if(confirmFails)throw Error('lost');saved=params[4];return [{result:{committed:true,tenantId:params[0],attemptId:params[2],reference:params[3],state:'READY',checkoutUrl:saved}}];}
  if(sql.includes('CheckoutQuarantine'))return [{result:{committed:true,state:'QUARANTINED'}}];
  throw Error('UNEXPECTED_SQL');
 },$disconnect:async()=>{}});
 const handler=buildBuyerCheckoutHandler({env:{...env,...(disabled?{STORVEX_BUYER_TEST_CHECKOUT_HTTP_ENABLED:'false'}:{})},clientFactory,transport:async()=>{provider++;return {ok:true,json:async()=>({status:'success',data:{link:url}})}}});
 return {handler,calls,get provider(){return provider}};
}
test('first checkout commits claim and link before HTTP response',async()=>{const h=harness(),r=response();await h.handler(request(),r);assert.equal(r.code,200);assert.equal(r.body.checkoutUrl,url);assert.equal(h.provider,1);assert.equal(h.calls.filter(x=>x.includes('CheckoutClaim')).length,1);assert.equal(h.calls.filter(x=>x.includes('CheckoutConfirm')).length,1);assert.equal(r.body.paymentVerified,false)});
test('same-key retry serves persisted URL without second provider call',async()=>{const h=harness(),a=response(),b=response();await h.handler(request(),a);await h.handler(request(),b);assert.equal(a.code,200);assert.equal(b.code,200);assert.equal(h.provider,1);assert.equal(b.body.checkoutUrl,a.body.checkoutUrl)});
test('inflight state prevents provider POST',async()=>{const h=harness({claimState:'IN_FLIGHT'}),r=response();await h.handler(request(),r);assert.equal(r.code,503);assert.equal(h.provider,0)});
test('failed confirmation does not report successful checkout',async()=>{const h=harness({confirmFails:true}),r=response();await h.handler(request(),r);assert.equal(r.code,503);assert.equal(h.provider,1);assert.ok(h.calls.some(x=>x.includes('CheckoutQuarantine')))});
test('disabled route cannot query postgres or provider',async()=>{const h=harness({disabled:true}),r=response();await h.handler(request(),r);assert.equal(r.code,503);assert.equal(h.calls.length,0);assert.equal(h.provider,0)});
