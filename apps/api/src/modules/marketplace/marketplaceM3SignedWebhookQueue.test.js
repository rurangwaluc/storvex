'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createM3SignedWebhookQueue,createM3SignedWebhookHttp}=require('./marketplaceM3SignedWebhookQueue');
const env={NODE_ENV:'development',STORVEX_MARKETPLACE_FLW_SANDBOX:'true',FLUTTERWAVE_LIVE_ENABLED:'false',STORVEX_M3_SIGNED_WEBHOOK_QUEUE_ENABLED:'true',STORVEX_MARKETPLACE_FLW_TEST_WEBHOOK_HASH:'a'.repeat(40)};
const ref='buyer_checkout_ref_00001', jobId='00000000-0000-4000-8000-000000000001';
const rawBody=Buffer.from(JSON.stringify({event:'charge.completed',data:{id:123456,tx_ref:ref,status:'successful',amount:99999999}}));
const headers={'verif-hash':env.STORVEX_MARKETPLACE_FLW_TEST_WEBHOOK_HASH};
const attempt={source:'RESTRICTED_POSTGRES_COMMITTED_ATTEMPT',reference:ref,tenantId:'gizmocean',recordId:'attempt123',provider:'FLUTTERWAVE',providerTransactionId:'123456',currency:'RWF',status:'PENDING',tenantOwned:true,stockReserved:true,financialOperationsEnabled:false,payoutAuthorized:false};
const setup=({e=env,a=attempt,ack={jobId,state:'PENDING',financialReleaseAuthorized:false}}={})=>{
 let reads=0,queued=0;
 let loaded;
 const handler=createM3SignedWebhookQueue({enabled:true,env:e,loadCommittedAttempt:async(...args)=>{reads++;loaded=args;return a},host:{enqueue:async()=>{queued++;return ack}}});
 return {handler,get reads(){return reads},get queued(){return queued},get loaded(){return loaded}};
};
test('signed webhook enqueues committed attempt but does not mark payment or ledger posted',async()=>{
 const h=setup(),r=await h.handler.admit({headers,rawBody});
 assert.equal(r.state,'QUEUED');assert.equal(r.paymentVerified,false);assert.equal(r.ledgerPosted,false);
 assert.equal(h.reads,1);assert.equal(h.queued,1);
 assert.deepEqual(h.loaded,[ref,123456]);
});
test('webhook payload amount and status are not authority for financial records',async()=>{
 const h=setup(),r=await h.handler.admit({headers,rawBody});assert.equal(r.paymentVerified,false);
});
test('invalid signature denied before DB',async()=>{const h=setup();await assert.rejects(h.handler.admit({headers:{'verif-hash':'bad'},rawBody}));assert.equal(h.reads,0);assert.equal(h.queued,0)});
test('missing committed attempt denied before queue',async()=>{const h=setup({a:null});await assert.rejects(h.handler.admit({headers,rawBody}),/ATTEMPT_DENIED/);assert.equal(h.queued,0)});
test('cross tenant or forged ownership denied',async()=>{const h=setup({a:{...attempt,tenantOwned:false}});await assert.rejects(h.handler.admit({headers,rawBody}));assert.equal(h.queued,0)});
test('wrong currency denied',async()=>{const h=setup({a:{...attempt,currency:'NGN'}});await assert.rejects(h.handler.admit({headers,rawBody}));assert.equal(h.queued,0)});
test('database-bound provider identity mismatch is denied',async()=>{const h=setup({a:{...attempt,providerTransactionId:'999999'}});await assert.rejects(h.handler.admit({headers,rawBody}));assert.equal(h.queued,0)});
test('queue failure never acknowledges',async()=>{const h=setup({ack:{jobId,state:'PENDING',financialReleaseAuthorized:true}});await assert.rejects(h.handler.admit({headers,rawBody}),/NOT_COMMITTED/)});
test('disabled and production refuse construction',()=>{for(const e of [{...env,NODE_ENV:'production'},{...env,FLUTTERWAVE_LIVE_ENABLED:'true'}])assert.throws(()=>setup({e}),/DISABLED/)});
test('HTTP 202 only after durable enqueue acknowledgement',async()=>{
 const h=createM3SignedWebhookHttp({enabled:true,env,loadCommittedAttempt:async()=>attempt,host:{enqueue:async()=>({jobId,state:'PENDING',financialReleaseAuthorized:false})}});
 const response={status(n){this.code=n;return this},json(o){this.body=o;return this}};
 await h({headers,body:rawBody},response);
 assert.equal(response.code,202);assert.equal(response.body.paymentVerified,false);
});
test('HTTP handler disabled by default returns 503',async()=>{const h=createM3SignedWebhookHttp({env});const response={status(n){this.code=n;return this},json(o){this.body=o;return this}};await h({headers,body:rawBody},response);assert.equal(response.code,503)});
