'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {eligible,createReviewHandoff}=require('./marketplaceM6OnlineOrderEligibility');
const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222';
const C='33333333-3333-4333-8333-333333333333',D='44444444-4444-4444-8444-444444444444';
const E='55555555-5555-4555-8555-555555555555';
function order(){return {id:A,tenantId:B,marketplaceCustomerId:C,status:'CONFIRMED',confirmedAt:new Date(),paymentMethod:'FLUTTERWAVE_ONLINE',currency:'RWF',subtotal:100000,deliveryFee:5000,total:105000,fulfilmentBranchId:D,items:[{id:E,productId:A,productTenantId:B,quantity:1}],reservations:[{tenantId:B,requestId:A,requestItemId:E,productId:A,branchId:D,quantity:1,releasedAt:null,completedAt:null}]};}
function rejects(o,code){assert.throws(()=>eligible({order:o,buyerId:C}),e=>e.code===code);}
test('valid confirmed online order and exact active reservation',()=>assert.equal(eligible({order:order(),buyerId:C}).amount,'105000'));
test('offline payment cannot create online custody',()=>{for(const m of ['PAY_ON_PICKUP','CASH_ON_DELIVERY','MOMO_ON_DELIVERY','SELLER_APPROVED_OTHER']){let o=order();o.paymentMethod=m;rejects(o,'M6_ONLINE_PAYMENT_METHOD_DENIED')}});
test('unconfirmed and cancelled orders denied',()=>{let o=order();o.status='REQUESTED';rejects(o,'M6_ONLINE_ORDER_NOT_CONFIRMED');o=order();o.cancelledAt=new Date();rejects(o,'M6_ONLINE_ORDER_NOT_CONFIRMED')});
test('buyer mismatch denied',()=>assert.throws(()=>eligible({order:order(),buyerId:D}),/M6_ONLINE_ORDER_OWNERSHIP_DENIED/));
test('product tenant mismatch denied',()=>{let o=order();o.items[0].productTenantId=D;rejects(o,'M6_ONLINE_PRODUCT_TENANT_DENIED')});
test('wrong branch and tenant reservation denied',()=>{let o=order();o.reservations[0].branchId=E;rejects(o,'M6_ONLINE_RESERVATION_DENIED');o=order();o.reservations[0].tenantId=E;rejects(o,'M6_ONLINE_RESERVATION_DENIED')});
test('released and oversubscribed reservations denied',()=>{let o=order();o.reservations[0].releasedAt=new Date();rejects(o,'M6_ONLINE_RESERVATION_DENIED');o=order();o.reservations[0].quantity=2;rejects(o,'M6_ONLINE_RESERVATION_QUANTITY_DENIED')});
test('inexact money denied',()=>{let o=order();o.total=105000.5;rejects(o,'M6_ONLINE_AMOUNT_NOT_EXACT')});
test('default disabled: never loads order',()=>{let calls=0;assert.throws(()=>createReviewHandoff({env:{NODE_ENV:'test'},loadVerifiedOrder:()=>{calls++},reserveCustody:()=>{calls++}}),/M6_ONLINE_HANDOFF_DISABLED/);assert.equal(calls,0)});
test('review handoff reads trusted order before custody and requires non-authorizing result',async()=>{let seq=[];let h=createReviewHandoff({env:{NODE_ENV:'test',STORVEX_M6_ONLINE_HANDOFF_REVIEW_ENABLED:'true'},loadVerifiedOrder:async()=>{seq.push('read');return order()},reserveCustody:async()=>{seq.push('custody');return {orderId:A,tenantId:B,amount:'105000',currency:'RWF',providerCheckoutAuthorized:false,payoutAuthorized:false,financialReleaseAuthorized:false}}});let result=await h({buyerId:C,orderId:A,sessionHandle:'session_abcdefghijklmn',idempotencyKey:'idempotency_abcdefghijklmn'});assert.equal(result.amount,'105000');assert.deepEqual(seq,['read','custody'])});
test('review handoff refuses result claiming provider authorization',async()=>{let h=createReviewHandoff({env:{NODE_ENV:'test',STORVEX_M6_ONLINE_HANDOFF_REVIEW_ENABLED:'true'},loadVerifiedOrder:async()=>order(),reserveCustody:async()=>({orderId:A,tenantId:B,amount:'105000',currency:'RWF',providerCheckoutAuthorized:true,payoutAuthorized:false,financialReleaseAuthorized:false})});await assert.rejects(h({buyerId:C,orderId:A,sessionHandle:'abcdefghijklm',idempotencyKey:'abcdefghijklm'}),/M6_ONLINE_CUSTODY_RESULT_DENIED/)});
