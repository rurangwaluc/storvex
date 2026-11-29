'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {handle,requireReviewEnabled,verifiedBuyerFromExistingMiddleware}=require('./marketplaceM6BuyerCustodyRoute');
const {deriveIds}=require('./marketplaceM6BuyerCheckoutCustody');
const previous=Object.fromEntries(['NODE_ENV','STORVEX_M6_CUSTODY_BRIDGE_REVIEW_ENABLED','STORVEX_M6_BUYER_HTTP_REVIEW_ENABLED','STORVEX_M6_REFERENCE_HMAC_KEY','FLUTTERWAVE_LIVE_ENABLED','STORVEX_M6_LIVE_PILOT_ENABLED'].map(k=>[k,process.env[k]]));
const enable=()=>Object.assign(process.env,{NODE_ENV:'test',STORVEX_M6_CUSTODY_BRIDGE_REVIEW_ENABLED:'true',STORVEX_M6_BUYER_HTTP_REVIEW_ENABLED:'true',STORVEX_M6_REFERENCE_HMAC_KEY:'m'.repeat(48),FLUTTERWAVE_LIVE_ENABLED:'false',STORVEX_M6_LIVE_PILOT_ENABLED:'false'});
const ids=()=>deriveIds(process.env.STORVEX_M6_REFERENCE_HMAC_KEY,{buyerId:'buyer_1',orderId:'order_1',idempotencyKey:'key_1234567890'});
function fixture(){
 const d=ids();const receipt={source:'RESTRICTED_POSTGRES_LIVE_CHECKOUT_WRITER',tenantId:'tenant_1',...d,buyerId:'buyer_1',orderId:'order_1',amount:'125000',currency:'RWF',commissionRateBps:300,stockReserved:true,idempotencyReserved:true,committed:false,checkoutAuthorized:false,providerCheckoutAuthorized:false,postingAuthorized:false,payoutAuthorized:false,financialReleaseAuthorized:false};
 let writes=0;
 const writerDb={$transaction:async fn=>{writes++;return fn({$executeRaw:async()=>1,$queryRaw:async (x)=>String(x[0]).includes('current_user AS role')?[{role:'storvex_marketplace_m6_live_checkout_writer',superuser:false,bypassrls:false,canlogin:false,can_execute:true,direct_payment_write:false,direct_ledger_write:false}]:[{receipt}]});}};
 const loadCommitted=async()=>({source:'RESTRICTED_POSTGRES_COMMITTED_CUSTODY',tenantId:receipt.tenantId,...d,orderId:'order_1',amount:'125000',currency:'RWF',countryCode:'RW',commissionRateBps:300,commissionBaseKind:'ITEM_SUBTOTAL',policyApproved:true,stockReserved:true,idempotencyReserved:true,sellerBearsProviderFee:true,payoutAuthorized:false,financialReleaseAuthorized:false});
 const req={method:'POST',params:{orderId:'order_1'},body:{orderId:'order_1'},marketplaceCustomer:{id:'buyer_1',status:'ACTIVE'},marketplaceCustomerSession:{id:'session_123456789',customerId:'buyer_1',isRevoked:false,expiresAt:new Date(Date.now()+60000)},headers:{origin:'http://localhost:3002','content-type':'application/json','idempotency-key':'key_1234567890'},get(name){return this.headers[name.toLowerCase()]},app:{locals:{storvexM6CustodyReview:{writerDb,loadCommitted,origin:'http://localhost:3002'}}}};
 const res={statusCode:200,status(v){this.statusCode=v;return this},json(v){this.body=v;return this}};
 return {req,res,writes:()=>writes};
}
test.after(()=>{for(const [k,v] of Object.entries(previous)){if(v===undefined)delete process.env[k];else process.env[k]=v;}});
test('verified session fields map to buyer principal, not request body',()=>{enable();const f=fixture();assert.deepEqual(verifiedBuyerFromExistingMiddleware(f.req),{verified:true,subject:'MARKETPLACE_BUYER',buyerId:'buyer_1',sessionHandle:'session_123456789'});});
test('accepted review request returns non-authorizing 202 after custody validation',async()=>{enable();const f=fixture();await handle(f.req,f.res);assert.equal(f.res.statusCode,202);assert.equal(f.res.body.checkoutAuthorized,false);assert.equal(f.writes(),1);});
test('route disabled before authentication if LIVE enabled',()=>{enable();process.env.FLUTTERWAVE_LIVE_ENABLED='true';const f=fixture();let next=0;requireReviewEnabled(f.req,f.res,()=>next++);assert.equal(next,0);assert.equal(f.res.statusCode,503);process.env.FLUTTERWAVE_LIVE_ENABLED='false';});
test('requires explicitly injected restricted backend connections',async()=>{enable();const f=fixture();delete f.req.app.locals.storvexM6CustodyReview;await handle(f.req,f.res);assert.equal(f.res.statusCode,503);assert.equal(f.writes(),0);});
test('path/body order mismatch denied before custody',async()=>{enable();const f=fixture();f.req.body.orderId='order_other';await handle(f.req,f.res);assert.equal(f.res.statusCode,400);assert.equal(f.writes(),0);});
test('expired database session denied before custody',async()=>{enable();const f=fixture();f.req.marketplaceCustomerSession.expiresAt=new Date(Date.now()-1000);await handle(f.req,f.res);assert.equal(f.res.statusCode,401);assert.equal(f.writes(),0);});
test('cross-buyer session denied before custody',async()=>{enable();const f=fixture();f.req.marketplaceCustomerSession.customerId='foreign_buyer';await handle(f.req,f.res);assert.equal(f.res.statusCode,401);assert.equal(f.writes(),0);});
test('no browser-controlled financial fields allowed',async()=>{enable();const f=fixture();f.req.body.amount=10;await handle(f.req,f.res);assert.equal(f.res.statusCode,400);assert.equal(f.writes(),0);});
test('wrong origin rejected by underlying boundary',async()=>{enable();const f=fixture();f.req.headers.origin='https://untrusted.example';await handle(f.req,f.res);assert.equal(f.res.statusCode,403);assert.equal(f.writes(),0);});
