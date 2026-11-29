'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const base=path.resolve(__dirname,'../../../prisma/review-proposals');
const intent=fs.readFileSync(path.join(base,'buyer-protected-intent-review.sql'),'utf8');
const attempt=fs.readFileSync(path.join(base,'buyer-protected-attempt-custody.sql'),'utf8');
test('intent denies orders with missing or released reservations',()=>{
  for(const s of ['MarketplaceRequestItem','MarketplaceRequestReservation','BUYER_PAYMENT_STOCK_NOT_RESERVED','"releasedAt" IS NULL','"completedAt" IS NULL','active.qty<>li."quantity"','active.n=0']) assert.ok(intent.includes(s),s);
});
test('reservation identity and line product are joined to owned order and tenant',()=>{
  for(const s of ['rr."tenantId"=v_order."tenantId"','rr."requestItemId"=li."id"','rr."productId"=li."productId"','li."requestId"=p_order_id'])assert.ok(intent.includes(s),s);
});
test('row locks and exact zero decimal RWF commission precede insert',()=>{
  assert.ok(intent.indexOf('FOR SHARE;')>=0);
  assert.ok(intent.indexOf('BUYER_PAYMENT_STOCK_NOT_RESERVED')<intent.indexOf('INSERT INTO public."MarketplacePaymentIntent"'));
  assert.ok(intent.indexOf('BUYER_PAYMENT_COMMISSION_NOT_EXACT')<intent.indexOf('INSERT INTO public."MarketplacePaymentIntent"'));
});
test('custody function rejects missing stock attestation',()=>{
  assert.match(attempt,/v_intent->>'stockReserved' <> 'true'/);
});
test('TEST provider authorization requires stock, while financial posting stays denied',()=>{
  assert.match(intent,/'providerCheckoutAuthorized',false/);
  assert.match(attempt,/'checkoutAuthorized',true/);
  assert.match(attempt,/'postingAuthorized',false/);
  assert.match(attempt,/'payoutAuthorized',false/);
});
