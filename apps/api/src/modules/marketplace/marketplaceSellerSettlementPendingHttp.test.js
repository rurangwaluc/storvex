"use strict";
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createBuyerTestCheckoutHttp}=require('./marketplaceBuyerTestCheckoutHttp');
const env={NODE_ENV:'development',STORVEX_MARKETPLACE_FLW_SANDBOX:'true',STORVEX_BUYER_TEST_CHECKOUT_HTTP_ENABLED:'true',FLUTTERWAVE_LIVE_ENABLED:'false'};
const request=()=>({marketplaceCustomer:{id:'buyer_1'},marketplaceCustomerSession:{id:'session_123456789',customerId:'buyer_1',isRevoked:false,expiresAt:new Date(Date.now()+60000).toISOString()},params:{orderId:'order_1'},body:{}});
const response=()=>({status(n){this.http=n;return this},json(body){this.body=body;return this}});
test('known review-only settlement block returns explicit 409 and no provider call',async()=>{
 let provider=0;
 const h=createBuyerTestCheckoutHttp({env,reserveRestrictedPendingIntent:async()=>({}),transport:async()=>{provider++},initiate:async()=>{const e=new Error('MARKETPLACE_TEST_SELLER_SETTLEMENT_PENDING');e.code=e.message;throw e;}});
 const r=response();await h(request(),r);
 assert.equal(r.http,409);assert.deepEqual(r.body,{code:'MARKETPLACE_TEST_SELLER_SETTLEMENT_PENDING'});assert.equal(provider,0);
});
test('arbitrary internal failures remain generic 503',async()=>{
 const h=createBuyerTestCheckoutHttp({env,reserveRestrictedPendingIntent:async()=>({}),transport:async()=>{},initiate:async()=>{throw Error('secret-db-details')}});
 const r=response();await h(request(),r);
 assert.equal(r.http,503);assert.deepEqual(r.body,{code:'MARKETPLACE_BUYER_TEST_CHECKOUT_UNAVAILABLE'});
});
test('production never receives settlement pending detail',async()=>{
 const h=createBuyerTestCheckoutHttp({env:{...env,NODE_ENV:'production'},reserveRestrictedPendingIntent:async()=>({}),transport:async()=>{},initiate:async()=>{throw Error('MARKETPLACE_TEST_SELLER_SETTLEMENT_PENDING')}});
 const r=response();await h(request(),r);
 assert.equal(r.http,503);
});
test('runtime retains review-only denial and never forwards candidate as splitEvidence',()=>{
 const src=fs.readFileSync(path.join(__dirname,'marketplaceBuyerCheckoutRuntime.js'),'utf8');
 assert.match(src,/candidate\.reviewOnly!==true/);
 assert.match(src,/throw pending; \/\/ Review-only evidence never authorizes payment/);
 assert.doesNotMatch(src,/splitEvidence:\s*candidate/);
});
