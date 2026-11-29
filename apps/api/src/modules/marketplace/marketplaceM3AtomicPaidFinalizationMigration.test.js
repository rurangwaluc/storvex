'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

const correction=fs.readFileSync(path.join(__dirname,
  '../../../prisma/migrations/20261114234500_marketplace_m3_atomic_paid_finalization/migration.sql'),'utf8');
const legacy=fs.readFileSync(path.join(__dirname,
  '../../../prisma/migrations/20261109150000_web05_verification_queue/migration.sql'),'utf8');
const recovery=fs.readFileSync(path.join(__dirname,
  '../../../prisma/migrations/20261114233000_marketplace_m3_financial_recovery_queue/migration.sql'),'utf8');

test('atomic finalizer posts then transitions PROCESSING to PAID',()=>{
  assert.match(correction,/CREATE FUNCTION public\."marketplaceFinalizeVerifiedPaymentM3"/);
  assert.match(correction,/marketplacePostVerifiedPaymentRealSchemaDraft/);
  assert.match(correction,/SET status='PAID'/);
  assert.match(correction,/status='PROCESSING'/);
  assert.match(correction,/payment_intent_status IS DISTINCT FROM 'PAID'/);
});

test('PAID replay revalidates one balanced existing journal without reposting',()=>{
  const paidBranch=correction.slice(correction.indexOf('-- PAID replay:'));
  assert.match(paidBranch,/disposition:='DUPLICATE'/);
  assert.match(paidBranch,/MarketplaceLedgerEntry/);
  assert.match(paidBranch,/debits<>credits/);
  assert.doesNotMatch(paidBranch,/marketplacePostVerifiedPaymentRealSchemaDraft/);
});

test('trusted fee, custody and approved 3 percent policy remain mandatory',()=>{
  assert.match(correction,/providerFeeVerified'<>'true'/);
  assert.match(correction,/MarketplaceWeb05PaymentReceiptCustody/);
  assert.match(correction,/"commissionRateBps" IS DISTINCT FROM 300/);
  assert.match(correction,/"feeBearer"='SELLER'/);
});

test('request completion is not coupled to payment finalization',()=>{
  assert.doesNotMatch(correction,/UPDATE public\."MarketplaceRequest"/);
  assert.doesNotMatch(correction,/SET\s+(?:"status"|status)\s*=\s*'COMPLETED'/);
});

test('legacy WEB-05 PAYMENT and TRANSFER completion function is preserved',()=>{
  assert.match(legacy,/q\.kind='PAYMENT'[\s\S]*c\."transactionId"=q\."recordId"/);
  assert.match(legacy,/q\.kind='TRANSFER'[\s\S]*c\."settlementId"=q\."recordId"/);
  assert.doesNotMatch(recovery,/CREATE OR REPLACE FUNCTION public\."marketplaceWeb05CompleteVerification"/);
  assert.doesNotMatch(correction,/CREATE OR REPLACE FUNCTION public\."marketplaceWeb05CompleteVerification"/);
});

test('pending-attempt ACK requires PAID, balanced ledger and a current authorized lease',()=>{
  assert.match(correction,/CREATE FUNCTION public\."marketplaceM3CompleteAttemptVerification"/);
  assert.match(correction,/i\.status='PAID'/);
  assert.match(correction,/sum\(le\.amount\).*side='DEBIT'/s);
  assert.match(correction,/q\."leaseToken"=p_token/);
  assert.match(correction,/q\."leaseUntil">clock_timestamp\(\)/);
});

test('ordinary app cannot finalize or acknowledge financial attempts',()=>{
  assert.match(correction,/has_function_privilege\('storvex_user',[\s\S]*marketplaceFinalizeVerifiedPaymentM3/);
  assert.match(correction,/has_function_privilege\('storvex_user',[\s\S]*marketplaceM3CompleteAttemptVerification/);
});
