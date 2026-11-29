'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {assertBuyerPaymentInitiation:check}=require('./marketplaceBuyerPaymentInitiationGuard');
const base=()=>({
 buyer:{id:'buyer_1',active:true}, session:{active:true,revoked:false,buyerId:'buyer_1'},
 order:{id:'order_1',tenantId:'tenant_1',buyerId:'buyer_1',status:'CONFIRMED',paymentVerified:false,refunded:false,cancelled:false,currency:'RWF',totalAmount:'125000'},
 review:{orderId:'order_1',tenantId:'tenant_1',buyerId:'buyer_1',serverConfirmed:true,stockReserved:true,expired:false,countryCode:'RW',currency:'RWF',amount:'125000'},
 policy:{approved:true,tenantId:'tenant_1',countryCode:'RW',currency:'RWF',rateBps:500,sellerBearsProviderFee:true,approvedSnapshotMatches:true},
 controls:{source:'TRUSTED_SERVER_TRANSACTION',releaseAuthorized:false,financialOperationsEnabled:false,providerCheckoutAuthorized:false}
});
const denial=(name,change,reason)=>test(name,()=>{const p=base();change(p);assert.throws(()=>check(p),e=>e.code===reason)});
test('trusted draft returns no checkout or posting authority',()=>{
 const p=check(base()); assert.equal(p.amount,'125000');assert.equal(p.checkoutAuthorized,false);assert.equal(p.postingAuthorized,false);assert.equal(p.releaseAuthorized,false);assert(Object.isFrozen(p));
});
denial('forged source rejected',p=>p.controls.source='BROWSER','BUYER_PAYMENT_RELEASE_DENIED');
denial('attempted enablement rejected',p=>p.controls.providerCheckoutAuthorized=true,'BUYER_PAYMENT_RELEASE_DENIED');
denial('revoked session rejected',p=>p.session.revoked=true,'BUYER_PAYMENT_BUYER_DENIED');
denial('inactive buyer rejected',p=>p.buyer.active=false,'BUYER_PAYMENT_BUYER_DENIED');
denial('other buyer order rejected',p=>p.order.buyerId='buyer_2','BUYER_PAYMENT_ORDER_DENIED');
denial('other tenant review rejected',p=>p.review.tenantId='tenant_2','BUYER_PAYMENT_REVIEW_DENIED');
denial('client amount mismatch rejected',p=>p.review.amount='124999','BUYER_PAYMENT_REVIEW_DENIED');
denial('invalid money rejected',p=>{p.review.amount='125000.0';p.order.totalAmount='125000.0'},'BUYER_PAYMENT_AMOUNT_INVALID');
denial('unsafe bigint rejected',p=>{p.review.amount='9223372036854775808';p.order.totalAmount='9223372036854775808'},'BUYER_PAYMENT_AMOUNT_INVALID');
denial('unreserved stock rejected',p=>p.review.stockReserved=false,'BUYER_PAYMENT_REVIEW_DENIED');
denial('expired review rejected',p=>p.review.expired=true,'BUYER_PAYMENT_REVIEW_DENIED');
denial('unapproved policy rejected',p=>p.policy.approved=false,'BUYER_PAYMENT_POLICY_DENIED');
denial('wrong commission rejected',p=>p.policy.rateBps=250,'BUYER_PAYMENT_POLICY_DENIED');
denial('platform paid provider fee rejected',p=>p.policy.sellerBearsProviderFee=false,'BUYER_PAYMENT_POLICY_DENIED');
denial('paid order rejected',p=>p.order.paymentVerified=true,'BUYER_PAYMENT_ORDER_DENIED');
denial('cancelled order rejected',p=>p.order.cancelled=true,'BUYER_PAYMENT_ORDER_DENIED');
denial('currency confusion rejected',p=>{p.review.countryCode='KE';p.review.currency='RWF'},'BUYER_PAYMENT_REVIEW_DENIED');
