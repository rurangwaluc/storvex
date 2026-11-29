'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.resolve(__dirname,'../prisma/review-proposals/buyer-protected-intent-review.sql'),'utf8');
test('no buyer-supplied tenant/rate/amount or split',()=>{
 assert.match(source,/p_order_id text, p_idempotency_key text/);
 assert.doesNotMatch(source,/p_tenant_id\s+text|p_amount\s+bigint|p_rate\s+integer|p_split\s+/);
});
test('session revocation and owner order locked',()=>{
 assert.match(source,/MarketplaceCustomerSession/);assert.match(source,/FOR UPDATE/);
 assert.match(source,/marketplaceCustomerId/);assert.match(source,/BUYER_PAYMENT_ORDER_DENIED/);
});
test('exact integer checkout, no floating conversions or rounding',()=>{
 assert.match(source,/BUYER_PAYMENT_AMOUNT_NOT_EXACT/); assert.match(source,/trunc\(/);
 assert.match(source,/9007199254740991/);
});
test('approved 5 percent versioned policy frozen',()=>{
 assert.match(source,/commissionRateBps/);assert.match(source,/"rateBps"=500/);
 assert.match(source,/"approvedByPlatformUserId" IS NOT NULL/);
});
test('tenant idempotency and immutable snapshot checked',()=>{
 assert.match(source,/ON CONFLICT \("tenantId","idempotencyKey"\)/);
 assert.match(source,/BUYER_PAYMENT_IDEMPOTENCY_CONFLICT/);
});
test('function has zero public grants or checkout permission',()=>{
 assert.match(source,/REVOKE ALL ON FUNCTION/);assert.doesNotMatch(source,/^GRANT\s/m);
 assert.match(source,/'providerCheckoutAuthorized',false/);
 assert.match(source,/'financialPostingAuthorized',false/);
});
