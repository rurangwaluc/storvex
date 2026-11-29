'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {createM6AuthenticatedBuyerHandoff}=require('./marketplaceM6AuthenticatedBuyerHandoff');
const buyer='11111111-1111-4111-8111-111111111111',tenant='22222222-2222-4222-8222-222222222222',
orderId='33333333-3333-4333-8333-333333333333',branch='44444444-4444-4444-8444-444444444444',
item='55555555-5555-4555-8555-555555555555',prod='66666666-6666-4666-8666-666666666666';
const env={NODE_ENV:'test',STORVEX_M6_AUTHENTICATED_HANDOFF_REVIEW_ENABLED:'true'};
const principal={buyerId:buyer,sessionHandle:'serverOnlySession123',active:true,verified:true};
const order=()=>({id:orderId,tenantId:tenant,marketplaceCustomerId:buyer,status:'CONFIRMED',confirmedAt:new Date(),cancelledAt:null,completedAt:null,paymentMethod:'FLUTTERWAVE_ONLINE',currency:'RWF',subtotal:100000,deliveryFee:5000,total:105000,fulfilmentBranchId:branch,
 items:[{id:item,productId:prod,productTenantId:tenant,quantity:1}],reservations:[{tenantId:tenant,requestId:orderId,requestItemId:item,productId:prod,branchId:branch,quantity:1,releasedAt:null,completedAt:null}]});
const receipt=()=>({status:'CUSTODY_COMMITTED_REVIEW_ONLY',reference:'svx_live_testreference1234567',tenantId:tenant,orderId,amount:'105000',currency:'RWF',paymentVerified:false,checkoutAuthorized:false,providerCheckoutAuthorized:false,postingAuthorized:false,payoutAuthorized:false,financialReleaseAuthorized:false});
function deps(overrides={}){let calls={auth:0,load:0,write:0};const d={env,resolveAuthenticatedBuyer:async()=>{calls.auth++;return {...principal}},loadVerifiedOrder:async()=>{calls.load++;return order()},reservePendingCustody:async()=>{calls.write++;return receipt()},...overrides};return {fn:createM6AuthenticatedBuyerHandoff(d),calls};}
const input={request:Object.freeze({body:{buyerId:'attacker',sessionHandle:'forged',amount:'1'}}),orderId,idempotencyKey:'uniqueAttempt_12345'};
test('default disabled, no dependency touched',()=>{let n=0;assert.throws(()=>createM6AuthenticatedBuyerHandoff({env:{NODE_ENV:'test'},resolveAuthenticatedBuyer:()=>n++,loadVerifiedOrder:()=>n++,reservePendingCustody:()=>n++}),/M6_AUTH_HANDOFF_DISABLED/);assert.equal(n,0)});
test('LIVE enabled denied',()=>assert.throws(()=>createM6AuthenticatedBuyerHandoff({...deps().fn,env:{...env,FLUTTERWAVE_LIVE_ENABLED:'true'}}),/M6_AUTH_HANDOFF_DISABLED/));
test('valid server principal -> verified order -> pending custody',async()=>{let passed;const {fn,calls}=deps({reservePendingCustody:async v=>{passed=v;calls.write++;return receipt()}});const out=await fn(input);assert.equal(out.status,'PENDING_PAYMENT_REVIEW_ONLY');assert.equal(passed.buyerId,buyer);assert.equal(passed.sessionHandle,principal.sessionHandle);assert.equal(calls.load,1)});
test('caller identity never used',async()=>{const {fn}=deps({resolveAuthenticatedBuyer:async()=>({...principal,buyerId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'})});await assert.rejects(fn(input),/M6_ONLINE_ORDER_OWNERSHIP_DENIED/)});
test('invalid input stops before authentication',async()=>{const {fn,calls}=deps();await assert.rejects(fn({...input,idempotencyKey:'x'}),/M6_AUTH_HANDOFF_INPUT_DENIED/);assert.equal(calls.auth,0)});
test('unverified principal denied before loading order',async()=>{const {fn,calls}=deps({resolveAuthenticatedBuyer:async()=>({...principal,verified:false})});await assert.rejects(fn(input),/M6_AUTH_HANDOFF_PRINCIPAL_DENIED/);assert.equal(calls.load,0)});
test('unexpected principal fields denied',async()=>{const {fn}=deps({resolveAuthenticatedBuyer:async()=>({...principal,tenantId:tenant})});await assert.rejects(fn(input),/M6_AUTH_HANDOFF_PRINCIPAL_DENIED/)});
test('offline order rejected before custody',async()=>{const {fn,calls}=deps({loadVerifiedOrder:async()=>({...order(),paymentMethod:'PAY_ON_PICKUP'})});await assert.rejects(fn(input),/M6_ONLINE_PAYMENT_METHOD_DENIED/);assert.equal(calls.write,0)});
test('wrong tenant product rejected before custody',async()=>{const {fn,calls}=deps({loadVerifiedOrder:async()=>({...order(),items:[{id:item,productId:prod,productTenantId:'other',quantity:1}]})});await assert.rejects(fn(input),/M6_ONLINE_PRODUCT_TENANT_DENIED/);assert.equal(calls.write,0)});
test('mismatched financial result denied',async()=>{const {fn}=deps({reservePendingCustody:async()=>({...receipt(),providerCheckoutAuthorized:true})});await assert.rejects(fn(input),/M6_AUTH_HANDOFF_CUSTODY_RESULT_DENIED/)});
test('pending receipt cannot claim provider verification',async()=>{const {fn}=deps({reservePendingCustody:async()=>({...receipt(),paymentVerified:true})});await assert.rejects(fn(input),/M6_AUTH_HANDOFF_CUSTODY_RESULT_DENIED/)});
