"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  requireCurrencyScale,
  requireMinorAmount,
  parseMajorToMinor,
  formatMinorToMajor,
} = require("../src/modules/marketplace/marketplaceCurrencyAmount");

// Test-only scales: do not certify market activation or provider support.
const zero = { currency: "RWF", fractionDigits: 0 };
const two = { currency: "KES", fractionDigits: 2 };

test("zero-digit test scale converts whole units exactly", () => {
  assert.equal(parseMajorToMinor({ amount: "125", ...zero }), "125");
  assert.equal(formatMinorToMajor({ amountMinor: "125", ...zero }), "125");
});
test("two-digit test scale converts fixed decimals exactly", () => {
  assert.equal(parseMajorToMinor({ amount: "125.30", ...two }), "12530");
  assert.equal(formatMinorToMajor({ amountMinor: "12530", ...two }), "125.30");
});
test("single fractional digit is right-padded exactly", () => {
  assert.equal(parseMajorToMinor({ amount: "5.2", ...two }), "520");
});
test("three-digit scale is supported without activating a market", () => {
  assert.equal(parseMajorToMinor({ amount: "1.234", currency: "AAA", fractionDigits: 3 }), "1234");
});
test("large financial values round-trip beyond JS safe integer", () => {
  const amount = "90071992547409930000.09";
  const minor = parseMajorToMinor({ amount, ...two });
  assert.equal(minor, "9007199254740993000009");
  assert.equal(formatMinorToMajor({ amountMinor: minor, ...two }), amount);
});
test("rejects extra fractions without rounding or truncating", () => {
  assert.throws(() => parseMajorToMinor({ amount: "1.001", ...two }), /PRECISION_INVALID/);
  assert.throws(() => parseMajorToMinor({ amount: "1.0", ...zero }), /PRECISION_INVALID/);
});
test("rejects floating-point numbers as major amounts", () => {
  for (const amount of [1.25, 1, NaN, Infinity]) {
    assert.throws(() => parseMajorToMinor({ amount, ...two }), /MAJOR_AMOUNT_INVALID/);
  }
});
test("rejects negative, exponential, grouped, and padded strings", () => {
  for (const amount of ["-1", "+1", "1e3", "1,000", "01", " 1", "1 ", ".5", "1.", ""]) {
    assert.throws(() => parseMajorToMinor({ amount, ...two }), /MAJOR_AMOUNT_INVALID/);
  }
});
test("rejects unknown or lowercase currency code formats", () => {
  for (const currency of ["rwf", "", "RW", "RWF1", null]) {
    assert.throws(() => requireCurrencyScale({ currency, fractionDigits: 0 }), /CODE_INVALID/);
  }
});
test("rejects missing, fractional, negative or unsupported digit scale", () => {
  for (const fractionDigits of [undefined, -1, 1.5, 4, "2", NaN]) {
    assert.throws(() => requireCurrencyScale({ currency: "RWF", fractionDigits }), /SCALE_INVALID/);
  }
});
test("scale is explicit: currency code alone cannot choose precision", () => {
  assert.throws(() => parseMajorToMinor({ amount: "1.23", currency: "KES" }), /SCALE_INVALID/);
});
test("never silently infers cross-currency conversions", () => {
  assert.deepEqual(requireCurrencyScale(two), two);
  assert.equal(Object.isFrozen(requireCurrencyScale(two)), true);
});
test("minor amounts reject floating-point numbers including safe integers", () => {
  for (const amountMinor of [1, 1.5, Number.MAX_SAFE_INTEGER, -1, "-1", "01", "1.0", "1e3", null]) {
    assert.throws(() => requireMinorAmount(amountMinor), /MINOR_AMOUNT_INVALID/);
  }
});
test("rejects negative bigint minor amounts and enforces positive-only mode", () => {
  assert.throws(() => requireMinorAmount(-1n), /MINOR_AMOUNT_INVALID/);
  assert.throws(() => requireMinorAmount("0", { allowZero: false }), /MINOR_AMOUNT_INVALID/);
  assert.equal(requireMinorAmount(0n), 0n);
});
test("minor-unit formatter rejects malformed input", () => {
  assert.throws(() => formatMinorToMajor({ amountMinor: "1.5", ...two }), /MINOR_AMOUNT_INVALID/);
});
test("small minor-unit values are formatted with leading zeros", () => {
  assert.equal(formatMinorToMajor({ amountMinor: "9", ...two }), "0.09");
  assert.equal(formatMinorToMajor({ amountMinor: "0", ...two }), "0.00");
});
