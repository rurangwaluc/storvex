"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { inspectMarketplacePosAmount: inspect } = require("../src/modules/marketplace/marketplacePosAmountBoundary");
const rw = { countryCode: "RW", currency: "RWF", fractionDigits: 0 };
const ke = { countryCode: "KE", currency: "KES", fractionDigits: 2 };

test("legacy whole-RWF safe Float retains exact minor units", () => {
  const r = inspect({ ...rw, sourceKind: "LEGACY_FLOAT", amount: 125 });
  assert.equal(r.amountMinor, "125");
  assert.equal(r.amountMajor, "125");
});
test("legacy safe whole-number Float can be scaled for preview", () => {
  assert.equal(inspect({ ...ke, sourceKind: "LEGACY_FLOAT", amount: 125 }).amountMinor, "12500");
});
test("fractional Float is rejected even if visually two decimals", () => {
  for (const amount of [0.1, 1.25, 1.2 + 0.1, 12.99]) {
    assert.throws(() => inspect({ ...ke, sourceKind: "LEGACY_FLOAT", amount }), /LEGACY_AMOUNT_NOT_EXACT/);
  }
});
test("unsafe and nonfinite legacy amounts are rejected", () => {
  for (const amount of [Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, -1, -0, "125"]) {
    assert.throws(() => inspect({ ...rw, sourceKind: "LEGACY_FLOAT", amount }), /LEGACY_AMOUNT_NOT_EXACT/);
  }
});
test("exact fractional decimal strings can be converted for review", () => {
  const r = inspect({ ...ke, sourceKind: "DECIMAL_STRING", amount: "125.30" });
  assert.equal(r.amountMinor, "12530");
  assert.equal(r.amountMajor, "125.30");
});
test("large exact decimal evidence does not lose precision", () => {
  const r = inspect({ ...ke, sourceKind: "DECIMAL_STRING", amount: "90071992547409930000.09" });
  assert.equal(r.amountMinor, "9007199254740993000009");
});
test("exact zero scale requires whole currency amounts", () => {
  assert.throws(() => inspect({ ...rw, sourceKind: "DECIMAL_STRING", amount: "1.5" }), /PRECISION_INVALID/);
});
test("amount scale rejects more decimal digits without rounding", () => {
  assert.throws(() => inspect({ ...ke, sourceKind: "DECIMAL_STRING", amount: "1.001" }), /PRECISION_INVALID/);
});
test("unknown and mismatched markets fail closed", () => {
  assert.throws(() => inspect({ countryCode: "KE", currency: "UGX", fractionDigits: 2, sourceKind: "DECIMAL_STRING", amount: "1.00" }), /CANDIDATE_UNSUPPORTED/);
  assert.throws(() => inspect({ countryCode: "ZZ", currency: "ZZZ", fractionDigits: 2, sourceKind: "DECIMAL_STRING", amount: "1.00" }), /CANDIDATE_UNSUPPORTED/);
});
test("missing or invalid source kind fails closed", () => {
  assert.throws(() => inspect({ ...rw, amount: 1 }), /SOURCE_KIND_INVALID/);
  assert.throws(() => inspect({ ...rw, sourceKind: "PAYMENT_PROVIDER", amount: "1" }), /SOURCE_KIND_INVALID/);
});
test("decimal evidence never accepts a JavaScript Number", () => {
  assert.throws(() => inspect({ ...ke, sourceKind: "DECIMAL_STRING", amount: 1.25 }), /DECIMAL_EVIDENCE_REQUIRED/);
});
test("requires explicit nonarbitrary precision and validates option types", () => {
  assert.throws(() => inspect({ countryCode: "KE", currency: "KES", sourceKind: "DECIMAL_STRING", amount: "1.25" }), /SCALE_INVALID/);
  assert.throws(() => inspect({ ...ke, sourceKind: "DECIMAL_STRING", amount: "1.25", allowZero: "no" }), /OPTION_INVALID/);
});
test("positive-only mode rejects zero", () => {
  assert.throws(() => inspect({ ...ke, sourceKind: "DECIMAL_STRING", amount: "0.00", allowZero: false }), /ZERO_AMOUNT_NOT_ALLOWED/);
});
test("review result never claims authoritative evidence or approval", () => {
  const r = inspect({ ...ke, sourceKind: "DECIMAL_STRING", amount: "1.25" });
  assert.equal(Object.isFrozen(r), true);
  for (const flag of ["sourceEvidenceVerified", "moneyPrecisionVerified", "providerCapabilityVerified", "commissionPolicyApproved", "financialOperationsEnabled", "collectionEnabled", "settlementEnabled", "payoutEnabled", "commissionRecognized", "receivableRecorded", "postingAuthorized"]) assert.equal(r[flag], false);
});
test("three-decimal scale is technically supported without market activation", () => {
  const r = inspect({ countryCode: "UG", currency: "UGX", fractionDigits: 3, sourceKind: "DECIMAL_STRING", amount: "1.234" });
  assert.equal(r.amountMinor, "1234");
  assert.equal(r.moneyPrecisionVerified, false);
});
