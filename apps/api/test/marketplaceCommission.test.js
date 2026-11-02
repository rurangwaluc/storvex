"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  requireCommissionRate,
  calculateMarketplaceCommission,
} = require("../src/modules/marketplace/marketplaceCommission");

function calculate(overrides = {}) {
  return calculateMarketplaceCommission({
    countryCode: "RW",
    currency: "RWF",
    commissionableAmount: "10000",
    rateBps: 250,
    policyReference: "TEST_POLICY_V1",
    ...overrides,
  });
}

test("explicit rate calculates exact RWF commission", () => {
  const result = calculate();

  assert.equal(result.commissionAmount, "250");
  assert.equal(result.sellerAmount, "9750");
  assert.equal(result.rateBps, 250);
});

test("zero commission requires an explicit zero rate", () => {
  const result = calculate({ rateBps: 0 });

  assert.equal(result.commissionAmount, "0");
  assert.equal(result.sellerAmount, "10000");
});

test("missing commission rate is rejected", () => {
  assert.throws(
    () => calculate({ rateBps: undefined }),
    /MARKETPLACE_COMMISSION_RATE_INVALID/
  );
});

test("fractional, negative and excessive rates fail", () => {
  for (const rate of [-1, 10.5, 10001, NaN, "2.5"]) {
    assert.throws(
      () => calculate({ rateBps: rate }),
      /MARKETPLACE_COMMISSION_RATE_INVALID/
    );
  }
});

test("100 percent rate is arithmetically bounded", () => {
  const result = calculate({ rateBps: 10000 });

  assert.equal(result.commissionAmount, "10000");
  assert.equal(result.sellerAmount, "0");
});

test("RWF fractional commission rounds half up", () => {
  const result = calculate({
    commissionableAmount: "101",
    rateBps: 500,
  });

  assert.equal(result.commissionAmount, "5");
  assert.equal(result.sellerAmount, "96");
});

test("half-unit ties round upward", () => {
  const result = calculate({
    commissionableAmount: "1",
    rateBps: 5000,
  });

  assert.equal(result.commissionAmount, "1");
  assert.equal(result.sellerAmount, "0");
});

test("large amounts remain exact", () => {
  const base = "90071992547409931234567890";
  const result = calculate({
    commissionableAmount: base,
    rateBps: 10000,
  });

  assert.equal(result.commissionAmount, base);
  assert.equal(result.sellerAmount, "0");
});

test("missing policy reference is rejected", () => {
  assert.throws(
    () => calculate({ policyReference: undefined }),
    /MARKETPLACE_COMMISSION_POLICY_REQUIRED/
  );
});

test("unreviewed markets cannot calculate commission", () => {
  assert.throws(
    () => calculate({
      countryCode: "KE",
      currency: "KES",
    }),
    /MARKETPLACE_MONEY_MARKET_UNSUPPORTED/
  );
});

test("invalid money amounts are rejected", () => {
  assert.throws(
    () => calculate({
      commissionableAmount: 100.25,
    }),
    /MARKETPLACE_MONEY_AMOUNT_INVALID/
  );
});

test("snapshot is immutable and auditable", () => {
  const result = calculate();

  assert.equal(Object.isFrozen(result), true);
  assert.equal(result.policyReference, "TEST_POLICY_V1");
  assert.equal(result.roundingMode, "HALF_UP");
  assert.equal(result.currency, "RWF");
  assert.equal(result.fractionDigits, 0);
});

test("does not infer fees or delivery charges", () => {
  const result = calculate({
    commissionableAmount: "8000",
  });

  assert.equal(result.commissionAmount, "200");
  assert.equal(result.sellerAmount, "7800");
  assert.equal(
    Object.hasOwn(result, "deliveryFee"),
    false
  );
});
