"use strict";
const test = require('node:test');
const assert = require('node:assert/strict');
const {reconcile} = require('./marketplaceWeb05Reconciliation');
function fixture(bps=300){
 return {
 tenantId:'tenant_test',transactionId:'txn_test',orderId:'order_test',currency:'RWF',countryCode:'RW',
 payment:{eligible:true,authoritativeEvidenceVerified:false,currency:'RWF',tenantId:'tenant_test',requestId:'order_test',
 commissionRateBps:bps,refundVerified:false,settlementVerified:false,providerFeesReconciled:false,
 gross:'125000',commission:bps===300?'3750':'6250',sellerBeforeProviderFees:bps===300?'121250':'118750'},
 refunds:[],settlementItems:[], providerFeeEvidence:{independentlyVerified:true}
 };
}
const denied = (out) => {
 assert.equal(out.eligible,false);
 assert.equal(out.releaseAuthorized,false);
 assert.equal(out.authoritativeEvidenceVerified,false);
 assert.equal(out.providerFeesReconciled,false);
 assert.equal(out.settlementReconciled,false);
 assert.equal(out.refundReconciled,false);
};
test('approved 300-bps policy reaches fee-custody hold, never release',()=>{
 const out=reconcile(fixture()); denied(out); assert.equal(out.reason,'PROVIDER_FEE_LEDGER_CONTRACT_NOT_APPROVED');
});
test('historic 500-bps policy still reaches fee-custody hold, never release',()=>{
 const out=reconcile(fixture(500));denied(out); assert.equal(out.reason,'PROVIDER_FEE_LEDGER_CONTRACT_NOT_APPROVED');
});
test('unsupported rate denied',()=>{const p=fixture(400);denied(reconcile(p));assert.equal(reconcile(p).reason,'PAYMENT_NOT_BASELINED');});
test('incorrect gross/commission/seller balance denied',()=>{const p=fixture();p.payment.sellerBeforeProviderFees='121251';denied(reconcile(p));assert.equal(reconcile(p).reason,'BALANCE_MISMATCH');});
test('missing independent provider fee evidence denied',()=>{const p=fixture();delete p.providerFeeEvidence;denied(reconcile(p));assert.equal(reconcile(p).reason,'PROVIDER_FEES_NOT_ATTESTED');});
test('refund remains blocked pending provider reversal evidence',()=>{const p=fixture();p.refunds=[{id:'refund_1',tenantId:p.tenantId,transactionId:p.transactionId,currency:'RWF',amount:'1000'}];denied(reconcile(p));assert.equal(reconcile(p).reason,'REFUND_PROVIDER_AND_REVERSAL_UNVERIFIED');});
test('settlement without provider custody remains blocked',()=>{const p=fixture();p.settlementItems=[{id:'item_1',tenantId:p.tenantId,transactionId:p.transactionId,settlementId:'settle_1',amount:'1000',settlement:{id:'settle_1',tenantId:p.tenantId,currency:'RWF',amount:'1000',status:'COMPLETED'}}];denied(reconcile(p));assert.equal(reconcile(p).reason,'TRANSFER_CUSTODY_UNVERIFIED');});
test('cross-tenant settlement denied',()=>{const p=fixture();p.settlementItems=[{id:'item_1',tenantId:'other',transactionId:p.transactionId,settlementId:'settle_1',amount:'1000'}];denied(reconcile(p));assert.equal(reconcile(p).reason,'SETTLEMENT_SCOPE_MISMATCH');});
test('over-settlement denied',()=>{const p=fixture();p.settlementItems=[{id:'item_1',tenantId:p.tenantId,transactionId:p.transactionId,settlementId:'settle_1',amount:'125000',settlement:{id:'settle_1',tenantId:p.tenantId,currency:'RWF',amount:'125000',status:'DRAFT'}}];denied(reconcile(p));assert.equal(reconcile(p).reason,'OVERSETTLEMENT');});
