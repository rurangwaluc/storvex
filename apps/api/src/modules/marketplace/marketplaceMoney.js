"use strict";

/*
 * STORVEX Marketplace financial amounts.
 *
 * Rwanda-first, extensible only through reviewed market policies.
 *
 * No exchange rates, commission rates, payment processing,
 * balance mutations, or provider integrations belong here.
 */

const MARKET_MONEY_POLICIES = Object.freeze({
  RW: Object.freeze({
    currency: "RWF",
    fractionDigits: 0,
  }),
});

function moneyError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

function requireMoneyPolicy(countryCode, currency) {
  if (
    typeof countryCode !== "string" ||
    typeof currency !== "string"
  ) {
    throw moneyError("MARKETPLACE_MONEY_MARKET_INVALID");
  }

  const country = countryCode.trim().toUpperCase();
  const code = currency.trim().toUpperCase();

  const policy = MARKET_MONEY_POLICIES[country];

  if (!policy || policy.currency !== code) {
    throw moneyError("MARKETPLACE_MONEY_MARKET_UNSUPPORTED");
  }

  return Object.freeze({
    countryCode: country,
    currency: code,
    fractionDigits: policy.fractionDigits,
  });
}

function exactAmount(value, { allowZero = true } = {}) {
  let amount;

  if (typeof value === "bigint") {
    amount = value;
  } else if (typeof value === "string") {
    if (!/^(0|[1-9][0-9]*)$/.test(value)) {
      throw moneyError("MARKETPLACE_MONEY_AMOUNT_INVALID");
    }

    amount = BigInt(value);
  } else if (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    !Object.is(value, -0)
  ) {
    amount = BigInt(value);
  } else {
    throw moneyError("MARKETPLACE_MONEY_AMOUNT_INVALID");
  }

  if (amount < 0n || (!allowZero && amount === 0n)) {
    throw moneyError("MARKETPLACE_MONEY_AMOUNT_INVALID");
  }

  return amount;
}

function exactAmountString(value, options) {
  return exactAmount(value, options).toString();
}

function addExactAmounts(values) {
  if (!Array.isArray(values) || values.length === 0) {
    throw moneyError("MARKETPLACE_MONEY_AMOUNTS_REQUIRED");
  }

  return values.reduce(
    (total, value) => total + exactAmount(value),
    0n
  );
}

function subtractExactAmounts(total, deduction) {
  const balance =
    exactAmount(total) - exactAmount(deduction);

  if (balance < 0n) {
    throw moneyError("MARKETPLACE_MONEY_INSUFFICIENT_AMOUNT");
  }

  return balance;
}

module.exports = {
  MARKET_MONEY_POLICIES,
  requireMoneyPolicy,
  exactAmount,
  exactAmountString,
  addExactAmounts,
  subtractExactAmounts,
};
