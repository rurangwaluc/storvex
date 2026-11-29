"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  allocateMarketplacePayment,
  COLLECTION_MODES,
} = require("../src/modules/marketplace/marketplaceAllocation");

function allocate(overrides = {}) {
  return allocateMarketplacePayment({
    countryCode: "RW",
    currency: "RWF",
    collectionMode: COLLECTION_MODES.SELLER,
    grossAmount: "12000",
    commissionableAmount: "10000",
    rateBps: 250,
    policyReference: "TEST_ONLY_V1",
    providerFee: "0",
    ...overrides,
  });
}

test("seller-collected funds are never marked as platform-held", () => {
  const result = allocate();
  assert.equal(result.fundsHeldByPlatform, "0");
  assert.equal(result.commissionAmount, "250");
  assert.equal(result.platformCommissionReceivable, "250");
  assert.equal(result.platformCommissionAllocation, "0");
  assert.equal(result.sellerPayableAllocation, "0");
  assert.equal(result.sellerProceeds, "11750");
});

test("platform-collected allocations conserve the gross amount", () => {
  const result = allocate({
    collectionMode: COLLECTION_MODES.PLATFORM,
    providerFee: "100",
  });

  assert.equal(result.fundsHeldByPlatform, "12000");
  assert.equal(result.platformCommissionReceivable, "0");
  assert.equal(result.platformCommissionAllocation, "250");
  assert.equal(result.providerFeeAllocation, "100");
  assert.equal(result.sellerPayableAllocation, "11650");

  assert.equal(
    BigInt(result.platformCommissionAllocation) +
      BigInt(result.providerFeeAllocation) +
      BigInt(result.sellerPayableAllocation),
    BigInt(result.grossAmount)
  );
});

test("does not implicitly commission the whole order total", () => {
  const result = allocate({
    grossAmount: "20000",
    commissionableAmount: "5000",
  });
  assert.equal(result.commissionAmount, "125");
});

test("requires an explicitly provided provider fee", () => {
  assert.throws(
    () => allocate({ providerFee: undefined }),
    /MARKETPLACE_MONEY_AMOUNT_INVALID/
  );
});

test("seller-collected allocation rejects provider charges", () => {
  assert.throws(
    () => allocate({ providerFee: "100" }),
    /MARKETPLACE_SELLER_PROVIDER_FEE_UNSUPPORTED/
  );
});

test("commission base cannot exceed the gross payment", () => {
  assert.throws(
    () => allocate({ commissionableAmount: "12001" }),
    /MARKETPLACE_COMMISSION_BASE_EXCEEDS_GROSS/
  );
});

test("deductions cannot exceed the collected amount", () => {
  assert.throws(
    () => allocate({
      collectionMode: COLLECTION_MODES.PLATFORM,
      rateBps: 10000,
      commissionableAmount: "12000",
      providerFee: "1",
    }),
    /MARKETPLACE_ALLOCATION_EXCEEDS_GROSS/
  );
});

test("unreviewed African currencies remain unsupported", () => {
  assert.throws(
    () => allocate({ countryCode: "KE", currency: "KES" }),
    /MARKETPLACE_MONEY_MARKET_UNSUPPORTED/
  );
});

test("invalid collection mode cannot be accepted", () => {
  assert.throws(
    () => allocate({ collectionMode: "UNKNOWN" }),
    /MARKETPLACE_COLLECTION_MODE_INVALID/
  );
});

test("financial allocation results are immutable", () => {
  assert.equal(Object.isFrozen(allocate()), true);
});

test("zero commission remains explicit", () => {
  const result = allocate({ rateBps: 0 });
  assert.equal(result.commissionAmount, "0");
  assert.equal(result.sellerProceeds, "12000");
});

test("large amounts conserve their exact value", () => {
  const gross = "90071992547409931234567890";
  const result = allocate({
    collectionMode: COLLECTION_MODES.PLATFORM,
    grossAmount: gross,
    commissionableAmount: "0",
    rateBps: 0,
    providerFee: "0",
  });
  assert.equal(result.sellerProceeds, gross);
});
