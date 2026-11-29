 'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createWeb05AdjustmentExpectedLoader}=require('./marketplaceWeb05AdjustmentExpectedLoader');
const {reviewFullRefund}=require('./marketplaceWeb05AdjustmentAccounting');
const at=new Date('2026-11-11T09:00:00Z');
const role={role:'storvex_web05_adjustment_ingest',superuser:false,bypass_rls:false,can_login:false};
const base={refundId:'r1',tenantId:'t1',transactionId:'tx1',providerRefundId:'123',providerRefundReference:'flw-r1',amount:10000n,currency:'RWF',refundStatus:'SUCCEEDED',completedAt:at,provider:'FLUTTERWAVE',providerTransactionId:'456',transactionCurrency:'RWF',paymentAmount:10000n,commissionPolicyId:'policy1',commissionRateBps:300,commissionApprovedAt:at,commissionBaseAmount:10000n,commissionBaseKind:'ITEM_SUBTOTAL',policyStatus:'APPROVED',policyRateBps:300,policyApprovedAt:at,policyBase:'ITEM_SUBTOTAL'};
const request={kind:'REFUND',tenantId:'t1',recordId:'r1'};
function loader(value){let count=0;const tx={$queryRaw:async()=> ++count===1?[role]:[value]};return createWeb05AdjustmentExpectedLoader(tx);}
for(const rate of [300,500]) test(`refund loader preserves approved ${rate} bps`,async()=>{
 const r=await loader({...base,commissionRateBps:rate,policyRateBps:rate})(request);
 assert.equal(r.commissionRateBps,rate);assert.equal(r.status,'AWAITING_PROVIDER_CHECK');assert.equal(r.releaseAuthorized,undefined);
});
for(const [name,overrides] of [
 ['mismatched policy snapshot',{policyRateBps:500}],
 ['unsupported rate',{commissionRateBps:250,policyRateBps:250}],
 ['unapproved policy',{policyStatus:'DRAFT'}],
 ['cross-tenant record',{tenantId:'other'}],
 ['changed approval timestamp',{commissionApprovedAt:new Date('2026-11-10')}],
])test(`refund loader fails closed: ${name}`,async()=>{
 await assert.rejects(loader({...base,...overrides})(request),/WEB05_EXPECTED_UNAVAILABLE/);
});
function payment(rate,commission){return {tenantId:'t1',requestId:'o1',transactionId:'tx1',currency:'RWF',provider:'FLUTTERWAVE',status:'POSTED',custodyVerified:true,ledgerBalanced:true,commissionPolicyApproved:true,commissionRateBps:rate,gross:'10000',commissionBase:'10000',commission:String(commission),sellerBeforeProviderFees:String(10000-commission)};}
function fullRefund(rate,commission){return {tenantId:'t1',orderId:'o1',transactionId:'tx1',payment:payment(rate,commission),refunds:[{id:'r1',refundReference:'ref1',tenantId:'t1',transactionId:'tx1',currency:'RWF',amount:'10000',status:'SUCCEEDED',providerRefundId:'pr1',completedAt:at}],refundCustody:{contractVersion:'WEB05_REFUND_CUSTODY_V1_APPROVED',installedByVerifiedMigration:true,tenantId:'t1',transactionId:'tx1',refundId:'r1',providerRefundId:'pr1',provider:'FLUTTERWAVE',providerStatus:'SUCCEEDED',verificationMethod:'PROVIDER_REQUERY',payloadSha256:'a'.repeat(64),currency:'RWF',amount:'10000',verifiedAt:at,releaseAuthorized:false}};}
for(const [rate,commission] of [[300,300],[500,500]])test(`full-refund ${rate} bps cannot activate posting`,()=>{
 const r=reviewFullRefund(fullRefund(rate,commission));assert.equal(r.reason,'REFUND_DB_ATTESTATION_NOT_INSTALLED');assert.equal(r.releaseAuthorized,false);assert.equal(r.eligible,false);
});
test('3 percent commission mismatch rejected',()=>{const x=fullRefund(300,500);assert.equal(reviewFullRefund(x).reason,'PAYMENT_ALLOCATION_MISMATCH');});
test('unsupported commission rate rejected',()=>{const x=fullRefund(250,250);assert.equal(reviewFullRefund(x).reason,'PAYMENT_SOURCE_UNVERIFIED');});
