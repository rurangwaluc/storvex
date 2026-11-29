'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const SOURCE=fs.readFileSync(path.join(__dirname,'marketplaceBuyerCheckoutRuntime.js'),'utf8');
const SQL='SELECT public."marketplaceBuyerReadSellerSubaccountReview"($1,$2) AS candidate';
const env={NODE_ENV:'development',STORVEX_MARKETPLACE_FLW_SANDBOX:'true',FLUTTERWAVE_LIVE_ENABLED:'false',STORVEX_BUYER_TEST_CHECKOUT_HTTP_ENABLED:'true',STORVEX_MARKETPLACE_TEST_SPLIT_ENABLED:'true',STORVEX_BUYER_CHECKOUT_RESTRICTED_DATABASE_URL:'postgresql://restricted:secret@127.0.0.1/storvex_local',STORVEX_BUYER_CHECKOUT_RESTRICTED_ROLE:'checkout_test_role',STORVEX_BUYER_CHECKOUT_CUSTODY_HMAC_SECRET:'012345678901234567890123456789ab'};
function harness(candidate){
 let initiated=0,reads=0,provider=0,received;
 const modules={
  './marketplaceBuyerTestCheckoutHttp':{createBuyerTestCheckoutHttp:({initiate})=>({initiate})},
  './marketplaceBuyerAttemptCustodyBoundary':{reserveBuyerAttemptReview:async()=>({checkoutAuthorized:true,status:'PENDING',attemptId:'svx_att_012345678901',reference:'svx_test_012345678901',tenantId:'sellerA',amount:'123',currency:'RWF'})},
  './marketplaceBuyerCheckoutSessionStore':{QUERIES:{claim:'QUERY_CLAIM',confirm:'QUERY_CONFIRM',quarantine:'QUERY_QUARANTINE'},createCheckoutSessionStore:()=>({})},
  './marketplaceBuyerProviderPersistentCheckout':{persistentTestCheckout:async()=>{initiated++;return {reference:'unused',checkoutUrl:'unused'}}},
  './marketplaceSellerOwnershipReader':{SQL,loadSellerOwnershipReview:async(input)=>{reads++;received=input;return candidate}}
 };
 const module={exports:{}};
 const wrapper=vm.runInNewContext('(function(require,module,exports,process){'+SOURCE+'\n})',{URL,fetch,AbortSignal,Error,BigInt,Buffer},{filename:'marketplaceBuyerCheckoutRuntime.js'});
 wrapper(x=>modules[x]||require(x),module,module.exports,{env});
 const factory=()=>({$queryRawUnsafe:async()=>[{role:'checkout_test_role',superuser:false,bypassrls:false,can_verify_write:false,can_journal_write:false}],$disconnect:async()=>{}});
 const handler=module.exports.buildBuyerCheckoutHandler({env,clientFactory:factory,transport:()=>{provider++}});
 return {handler,counts:()=>({reads,initiated,provider,received}),executor:module.exports.newExecutor({env,clientFactory:factory})};
}
const candidate={tenantId:'sellerA',reviewOnly:true,checkoutAuthorized:false,providerBusinessIdentityVerified:false,settlementVerified:false};
test('installed review-only reader is used for split attempts, never provider',async()=>{
 const h=harness(candidate);
 await assert.rejects(h.handler.initiate({buyerId:'buyer1',orderId:'order1',sessionHandle:'session1'}),/BUYER_CHECKOUT_RUNTIME_UNAVAILABLE/);
 assert.equal(h.counts().reads,1);assert.equal(h.counts().initiated,0);assert.equal(h.counts().provider,0);
 assert.equal(h.counts().received.attemptId,'svx_att_012345678901');
 assert.equal(h.counts().received.reference,'svx_test_012345678901');
});
test('cross-tenant seller candidate is denied without provider',async()=>{
 const h=harness({...candidate,tenantId:'sellerB'});
 await assert.rejects(h.handler.initiate({buyerId:'buyer1',orderId:'order1',sessionHandle:'session1'}));
 assert.equal(h.counts().initiated,0);assert.equal(h.counts().provider,0);
});
test('review-only flag can never be elevated by a fake candidate',async()=>{
 const h=harness({...candidate,reviewOnly:false,checkoutAuthorized:true,providerBusinessIdentityVerified:true,settlementVerified:true});
 await assert.rejects(h.handler.initiate({buyerId:'buyer1',orderId:'order1',sessionHandle:'session1'}));
 assert.equal(h.counts().initiated,0);assert.equal(h.counts().provider,0);
});
test('restricted SQL only permits exact seller reader query and two parameters',async()=>{
 const h=harness(candidate);
 await assert.rejects(h.executor({}, {sql:SQL,params:['id']}));
 await assert.rejects(h.executor({}, {sql:'SELECT * FROM public."MarketplaceSellerSubaccount"',params:[]}));
});
