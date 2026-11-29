"use strict";
const test=require('node:test'),assert=require('node:assert/strict');
const {reviewFullRefund,reviewProviderFees,reviewSettlements}=require('./marketplaceWeb05AdjustmentAccounting');
const ID='tenant_a',TX='tx_a';
const payment={tenantId:ID,requestId:'order_a',transactionId:TX,currency:'RWF',provider:'FLUTTERWAVE',
  status:'POSTED',custodyVerified:true,ledgerBalanced:true,commissionPolicyApproved:true,
  commissionRateBps:500,gross:'5000',commissionBase:'5000',commission:'250',sellerBeforeProviderFees:'4750'};
const refund={id:'refund_a',refundReference:'ref_a',tenantId:ID,transactionId:TX,
  currency:'RWF',amount:'5000',status:'SUCCEEDED',providerRefundId:'provider_ref_a',completedAt:'2026-11-09'};
const custody={contractVersion:'WEB05_REFUND_CUSTODY_V1_APPROVED',installedByVerifiedMigration:true,
  tenantId:ID,transactionId:TX,refundId:'refund_a',providerRefundId:'provider_ref_a',
  provider:'FLUTTERWAVE',providerStatus:'SUCCEEDED',verificationMethod:'PROVIDER_REQUERY',
  payloadSha256:'a'.repeat(64),currency:'RWF',amount:'5000',verifiedAt:'2026-11-09',releaseAuthorized:false};
const ref=()=>({tenantId:ID,orderId:'order_a',transactionId:TX,payment:{...payment},refunds:[{...refund}],refundCustody:{...custody}});
function rejected(r){ assert.equal(r.eligible,false);assert.equal(r.releaseAuthorized,false);assert.equal(r.authoritativeEvidenceVerified,false); }
test('full refund evidence cannot falsely activate uninstalled custody contract',()=>{const r=reviewFullRefund(ref());rejected(r);assert.equal(r.reason,'REFUND_DB_ATTESTATION_NOT_INSTALLED');});
for(const [name,change,why] of [
 ['cross tenant',x=>x.refunds[0].tenantId='another','FULL_REFUND_NOT_CONFIRMED'],
 ['cross transaction',x=>x.refunds[0].transactionId='other','FULL_REFUND_NOT_CONFIRMED'],
 ['partial refund',x=>x.refunds[0].amount='2500','FULL_REFUND_NOT_CONFIRMED'],
 ['requested only',x=>x.refunds[0].status='REQUESTED','FULL_REFUND_NOT_CONFIRMED'],
 ['fake succeeded without provider ID',x=>x.refunds[0].providerRefundId=null,'FULL_REFUND_NOT_CONFIRMED'],
 ['duplicate refund',x=>x.refunds.push({...refund,id:'refund_b'}),'REFUND_CARDINALITY_UNSUPPORTED'],
 ['wrong commission',x=>x.payment.commission='125','PAYMENT_ALLOCATION_MISMATCH'],
 ['wrong policy',x=>x.payment.commissionRateBps=250,'PAYMENT_SOURCE_UNVERIFIED'],
 ['no custody',x=>delete x.refundCustody,'REFUND_CUSTODY_CONTRACT_MISSING'],
 ['fake hash',x=>x.refundCustody.payloadSha256='invalid','REFUND_CUSTODY_CONTRACT_MISSING'],
 ['missing migration proof',x=>x.refundCustody.installedByVerifiedMigration=false,'REFUND_CUSTODY_CONTRACT_MISSING'],
 ['cross tenant custody',x=>x.refundCustody.tenantId='another','REFUND_CUSTODY_CONTRACT_MISSING'],
 ['too large value',x=>x.payment.gross='9223372036854775808','INVALID_ADJUSTMENT_EVIDENCE'],
 ['negative value',x=>x.payment.gross='-1','INVALID_ADJUSTMENT_EVIDENCE'],
 ['fractional money',x=>x.refunds[0].amount='5000.00','INVALID_ADJUSTMENT_EVIDENCE']
]) test(name,()=>{const x=ref();change(x);const r=reviewFullRefund(x);rejected(r);assert.equal(r.reason,why);});
const fee=()=>({tenantId:ID,transactionId:TX,feeRecords:[{id:'fee_a',tenantId:ID,transactionId:TX,currency:'RWF',provider:'FLUTTERWAVE',amount:'10'}]});
test('fee records without custody ledger remain unavailable',()=>{const r=reviewProviderFees(fee());rejected(r);assert.equal(r.reason,'PROVIDER_FEE_CUSTODY_AND_LEDGER_MISSING');});
test('missing fee records cannot imply free provider processing',()=>{const x=fee();x.feeRecords=[];assert.equal(reviewProviderFees(x).reason,'PROVIDER_FEE_ZERO_UNATTESTED');});
test('fee cross tenant denied',()=>{const x=fee();x.feeRecords[0].tenantId='other';assert.equal(reviewProviderFees(x).reason,'PROVIDER_FEE_SCOPE_MISMATCH');});
test('duplicate fee denied',()=>{const x=fee();x.feeRecords.push({...x.feeRecords[0]});assert.equal(reviewProviderFees(x).reason,'PROVIDER_FEE_SCOPE_MISMATCH');});
const transfer={tenantId:ID,settlementId:'settle_a',provider:'FLUTTERWAVE',providerStatus:'COMPLETED',
 verificationMethod:'PROVIDER_REQUERY',payloadSha256:'b'.repeat(64),releaseAuthorized:false,
 providerTransferId:'transfer_a',currency:'RWF',amount:'1000'};
const settlement=()=>({tenantId:ID,transactionId:TX,sellerBeforeProviderFees:'4750',items:[{id:'item_a',settlementId:'settle_a',tenantId:ID,
 transactionId:TX,currency:'RWF',amount:'1000',settlement:{id:'settle_a',tenantId:ID,currency:'RWF',amount:'1000',status:'COMPLETED',providerTransferId:'transfer_a'},transferCustody:{...transfer}}]});
test('custody-only settlement does not prove ledger/fee allocation',()=>{const r=reviewSettlements(settlement());rejected(r);assert.equal(r.reason,'SETTLEMENT_LEDGER_RECONCILIATION_MISSING');});
test('no transfer custody',()=>{const x=settlement();delete x.items[0].transferCustody;assert.equal(reviewSettlements(x).reason,'TRANSFER_CUSTODY_UNVERIFIED');});
test('over settlement',()=>{const x=settlement();x.items[0].amount='4751';assert.equal(reviewSettlements(x).reason,'OVER_SETTLEMENT');});
test('wrong transfer id',()=>{const x=settlement();x.items[0].transferCustody.providerTransferId='wrong';assert.equal(reviewSettlements(x).reason,'TRANSFER_CUSTODY_UNVERIFIED');});
test('pending cannot count paid',()=>{const x=settlement();x.items[0].settlement.status='PENDING';assert.equal(reviewSettlements(x).reason,'SETTLEMENT_LEDGER_RECONCILIATION_MISSING');});
test('unknown status',()=>{const x=settlement();x.items[0].settlement.status='MAGIC';assert.equal(reviewSettlements(x).reason,'UNKNOWN_SETTLEMENT_STATUS');});
test('wrong parent tenant',()=>{const x=settlement();x.items[0].settlement.tenantId='other';assert.equal(reviewSettlements(x).reason,'SETTLEMENT_PARENT_MISMATCH');});
