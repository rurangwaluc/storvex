'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {createM6BuyerCustodyHttp}=require('./marketplaceM6BuyerCustodyHttp');
const {deriveIds}=require('./marketplaceM6BuyerCheckoutCustody');
const env={NODE_ENV:'test',STORVEX_M6_CUSTODY_BRIDGE_REVIEW_ENABLED:'true',STORVEX_M6_REFERENCE_HMAC_KEY:'m'.repeat(48)};
const principal={verified:true,subject:'MARKETPLACE_BUYER',buyerId:'buyer_123',sessionHandle:'session_123456789'};
const body={orderId:'order_123'};
const key='request_123456789';
function setup({authenticateBuyer=async()=>principal,override={},environment=env}={}){
 let calls=0,authCalls=0;const ids=deriveIds(env.STORVEX_M6_REFERENCE_HMAC_KEY,{buyerId:principal.buyerId,orderId:body.orderId,idempotencyKey:key});
 const receipt={source:'RESTRICTED_POSTGRES_LIVE_CHECKOUT_WRITER',tenantId:'test_tenant',...ids,buyerId:principal.buyerId,orderId:body.orderId,amount:'125000',currency:'RWF',commissionRateBps:300,stockReserved:true,idempotencyReserved:true,committed:false,checkoutAuthorized:false,providerCheckoutAuthorized:false,postingAuthorized:false,payoutAuthorized:false,financialReleaseAuthorized:false};
 const writerDb={$transaction:async fn=>{calls++;return fn({$executeRaw:async()=>1,$queryRaw:async x=>String(x[0]).includes('current_user AS role')?[{role:'storvex_marketplace_m6_live_checkout_writer',superuser:false,bypassrls:false,canlogin:false,can_execute:true,direct_payment_write:false,direct_ledger_write:false}]:[{receipt}]});}};
 const loadCommitted=async()=>({source:'RESTRICTED_POSTGRES_COMMITTED_CUSTODY',tenantId:receipt.tenantId,...ids,orderId:body.orderId,amount:receipt.amount,currency:'RWF',countryCode:'RW',commissionRateBps:300,commissionBaseKind:'ITEM_SUBTOTAL',policyApproved:true,stockReserved:true,idempotencyReserved:true,sellerBearsProviderFee:true,payoutAuthorized:false,financialReleaseAuthorized:false});
 const handler=createM6BuyerCustodyHttp({env:environment,authenticateBuyer:async req=>{authCalls++;return authenticateBuyer(req)},writerDb,loadCommitted,origin:'http://localhost:3002'});
 const req={method:'POST',body,headers:{origin:'http://localhost:3002','content-type':'application/json','idempotency-key':key},get(n){return this.headers[n.toLowerCase()]},...override};
 const res={statusCode:200,status(code){this.statusCode=code;return this},json(value){this.body=value;return this}};
 return {handler,req,res,calls:()=>calls,authCalls:()=>authCalls};
}
async function run(f){await f.handler(f.req,f.res);return f.res}
test('valid authenticated review request returns custody-only response',async()=>{const f=setup();const r=await run(f);assert.equal(r.statusCode,202);assert.equal(r.body.checkoutAuthorized,false);assert.equal(r.body.providerCheckoutAuthorized,false);assert.equal(f.calls(),1)});
test('production disabled before authentication or database',async()=>{const f=setup({environment:{...env,NODE_ENV:'production'}});assert.equal((await run(f)).statusCode,503);assert.equal(f.authCalls(),0);assert.equal(f.calls(),0)});
test('LIVE flag disabled before authentication or database',async()=>{const f=setup({environment:{...env,FLUTTERWAVE_LIVE_ENABLED:'true'}});assert.equal((await run(f)).statusCode,503);assert.equal(f.authCalls(),0)});
test('rejects wrong origin before authentication',async()=>{const f=setup({override:{headers:{origin:'https://attacker.test','content-type':'application/json','idempotency-key':key}}});assert.equal((await run(f)).statusCode,403);assert.equal(f.authCalls(),0)});
test('rejects missing origin',async()=>{const f=setup();delete f.req.headers.origin;assert.equal((await run(f)).statusCode,403)});
test('rejects GET',async()=>{const f=setup({override:{method:'GET'}});assert.equal((await run(f)).statusCode,405)});
test('rejects non-JSON',async()=>{const f=setup();f.req.headers['content-type']='text/plain';assert.equal((await run(f)).statusCode,415)});
test('rejects browser-supplied tenant and amount',async()=>{const f=setup({override:{body:{orderId:'order_123',tenantId:'test_tenant',amount:1}}});assert.equal((await run(f)).statusCode,400);assert.equal(f.authCalls(),0)});
test('rejects browser-supplied buyer identity',async()=>{const f=setup({override:{body:{orderId:'order_123',buyerId:'buyer_123'}}});assert.equal((await run(f)).statusCode,400)});
test('rejects short idempotency key',async()=>{const f=setup();f.req.headers['idempotency-key']='short';assert.equal((await run(f)).statusCode,400)});
test('rejects unverified server session',async()=>{const f=setup({authenticateBuyer:async()=>({...principal,verified:false})});assert.equal((await run(f)).statusCode,401);assert.equal(f.calls(),0)});
test('rejects business/owner principal',async()=>{const f=setup({authenticateBuyer:async()=>({...principal,subject:'TENANT_OWNER'})});assert.equal((await run(f)).statusCode,401)});
test('rejects server session missing handle',async()=>{const f=setup({authenticateBuyer:async()=>({...principal,sessionHandle:null})});assert.equal((await run(f)).statusCode,401)});
test('fails closed when restricted writer errors',async()=>{const f=setup({authenticateBuyer:async()=>{throw new Error('sensitive session detail')}});const r=await run(f);assert.equal(r.statusCode,503);assert.equal(JSON.stringify(r.body).includes('sensitive'),false)});
