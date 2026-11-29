'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {verifyBe08PostingConsistency:check} = require('./marketplaceWeb05LedgerConsistency');
function fixture({newM3=true}={}) {
 const tenantId='tenant1', requestId='order1';
 const snap={policyId:'policy1',baseAmount:'125000',rateBps:300,baseKind:'ITEM_SUBTOTAL',approvedAt:'2026-11-19T10:00:00.000'};
 const intent={id:'intent1',tenantId,requestId,currency:'RWF',countryCode:'RW',amount:'125000',commissionBaseAmount:'125000',commissionRateBps:300,commissionBaseKind:'ITEM_SUBTOTAL',commissionPolicyId:'policy1',commissionApprovedAt:snap.approvedAt,status:'PAID'};
 const transaction={id:'tx1',tenantId,intentId:'intent1',currency:'RWF',provider:'FLUTTERWAVE',verifiedAt:'2026-11-19',providerTransactionId:'10621165',amount:'125000',commissionSnapshot:{...snap}};
 const sourceSnapshot=newM3?{...snap,providerFeeAmount:'4750',providerSettlementAmount:'120250',feeBearer:'SELLER',providerTransactionId:'10621165',feePolicyId:'sellerfee1'}:{...snap};
 const ledger={id:'event1',tenantId,requestId,verifiedTransactionId:'tx1',currency:'RWF',countryCode:'RW',status:'POSTED',postedAt:'2026-11-19',eventType:'PLATFORM_PAYMENT_ALLOCATION',sourceSnapshot};
 const debit=newM3?'120250':'125000',seller=newM3?'116500':'121250';
 const entries=[['PROCESSOR_RECEIVABLE','DEBIT',debit],['SELLER_PAYABLE_PENDING','CREDIT',seller],['PLATFORM_COMMISSION_PENDING','CREDIT','3750']].map(([accountCode,side,amount])=>({tenantId,eventId:'event1',accountCode,side,amount}));
 return {intent,transaction,ledger,entries};
}
test('M3 RWF 125000: fee 4750 commission 3750 seller 116500 eligible for internal provenance review only',()=>{
 const r=check(fixture()); assert.equal(r.eligibleForProvenanceReview,true);assert.equal(r.authoritativeEvidenceVerified,false);assert.equal(r.canRequestPayout,false);
});
test('historic gross-funded ledger remains compatible',()=>assert.equal(check(fixture({newM3:false})).eligibleForProvenanceReview,true));
for(const [name,mutate] of [
 ['foreign tenant',f=>{f.entries[0].tenantId='foreign'}],
 ['fee mismatch',f=>{f.ledger.sourceSnapshot.providerFeeAmount='4751'}],
 ['seller credit mismatch',f=>{f.entries[1].amount='116501'}],
 ['processor receivable mismatch',f=>{f.entries[0].amount='125000'}],
 ['fee bearer mismatch',f=>{f.ledger.sourceSnapshot.feeBearer='BUYER'}],
 ['provider tx mismatch',f=>{f.ledger.sourceSnapshot.providerTransactionId='other'}],
 ['missing fee policy',f=>{f.ledger.sourceSnapshot.feePolicyId=''}],
 ['unposted',f=>{f.ledger.status='DRAFT'}],
 ['duplicate journal account',f=>{f.entries[1].accountCode='PROCESSOR_RECEIVABLE'}],
 ]) test(`fail closed: ${name}`,()=>{const f=fixture(); mutate(f);assert.equal(check(f).eligibleForProvenanceReview,false)});
