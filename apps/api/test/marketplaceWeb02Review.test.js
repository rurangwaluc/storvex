const test = require("node:test");
const assert = require("node:assert/strict");
const { __private } = require("../src/modules/marketplace/marketplace.request.service");

const seller = { tenantId: "seller-a", publicSlug: "shop-a" };
const input = {
  fulfilmentMethod: "DELIVERY", paymentMethod: "SELLER_APPROVED_OTHER",
  deliveryAddress: "Kigali", deliveryArea: "Gasabo",
  deliveryLocality: "Remera", deliveryCoverage: null,
};
const terms = {
  sellerCurrency: "RWF", subtotal: 2500, deliveryFee: 500, total: 3000,
  requestItems: [{ productId: 11, productSlugSnapshot: "a", quantity: 2,
    unitPrice: 1250, lineTotal: 2500 }],
};
test("review fingerprint deterministically binds authoritative terms", () => {
  const a = __private.marketplaceReviewFingerprint(seller, input, terms);
  assert.match(a, /^[a-f0-9]{64}$/);
  assert.equal(a, __private.marketplaceReviewFingerprint(seller, input, terms));
});
test("review fingerprint rejects tenant/currency/price/stock/fulfilment substitution", () => {
  const base = __private.marketplaceReviewFingerprint(seller, input, terms);
  const changes = [
    [{ ...seller, tenantId: "seller-b" }, input, terms],
    [seller, input, { ...terms, sellerCurrency: "KES" }],
    [seller, input, { ...terms, total: 3001 }],
    [seller, input, { ...terms, requestItems: [{ ...terms.requestItems[0], quantity: 1 }] }],
    [seller, { ...input, fulfilmentMethod: "PICKUP" }, terms],
    [seller, { ...input, deliveryAddress: "New address" }, terms],
  ];
  for (const args of changes) assert.notEqual(base, __private.marketplaceReviewFingerprint(...args));
});
