"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  requireMoneyPolicy,
  exactAmount,
  exactAmountString,
  addExactAmounts,
  subtractExactAmounts,
} = require("../src/modules/marketplace/marketplaceMoney");

test("Rwanda supports exact RWF amounts", () => {
  assert.deepEqual(
    requireMoneyPolicy("rw", "rwf"),
    {
      countryCode: "RW",
      currency: "RWF",
      fractionDigits: 0,
    }
  );
});

test("unreviewed African markets remain disabled", () => {
  for (const country of ["UG", "KE", "TZ", "NG", "GH"]) {
    assert.throws(
      () => requireMoneyPolicy(country, "RWF"),
      /MARKETPLACE_MONEY_MARKET_UNSUPPORTED/
    );
  }
});

test("rejects invalid country and currency combinations", () => {
  assert.throws(
    () => requireMoneyPolicy("RW", "USD"),
    /MARKETPLACE_MONEY_MARKET_UNSUPPORTED/
  );
});

test("accepts exact nonnegative integer amounts", () => {
  assert.equal(exactAmount(10000), 10000n);
  assert.equal(exactAmount("10000"), 10000n);
  assert.equal(exactAmount(0n), 0n);
});

test("rejects fractional and unsafe floating-point values", () => {
  for (const value of [
    10.5,
    NaN,
    Infinity,
    Number.MAX_SAFE_INTEGER + 1,
    "10.50",
    "1e3",
    -1,
    -0,
  ]) {
    assert.throws(
      () => exactAmount(value),
      /MARKETPLACE_MONEY_AMOUNT_INVALID/
    );
  }
});

test("positive-only amounts reject zero", () => {
  assert.throws(
    () => exactAmount(0, { allowZero: false }),
    /MARKETPLACE_MONEY_AMOUNT_INVALID/
  );
});

test("large amounts remain exact as decimal strings", () => {
  const value = "90071992547409931234567890";

  assert.equal(exactAmountString(value), value);
});

test("amount addition is exact", () => {
  assert.equal(
    addExactAmounts(["10000", "2500", "500"]),
    13000n
  );
});

test("amount subtraction is exact", () => {
  assert.equal(
    subtractExactAmounts("13000", "2500"),
    10500n
  );
});

test("deductions cannot exceed available amounts", () => {
  assert.throws(
    () => subtractExactAmounts(100, 101),
    /MARKETPLACE_MONEY_INSUFFICIENT_AMOUNT/
  );
});
