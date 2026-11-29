"use strict";

/*
 * Exact presentation-unit <-> minor-unit conversion for future markets.
 * This is a format/precision utility, NOT a currency registry, ISO 4217
 * authority, payment-provider capability check, commission policy, or
 * authorization to transact. No database or external calls.
 *
 * Examples: with an independently verified 0-digit scale, "125" -> "125";
 * with a separately authorized 2-digit scale, "125.30" -> "12530".
 * Never accept JS floating-point major amounts for accounting.
 */

function currencyAmountError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

function requireCurrencyScale({ currency, fractionDigits } = {}) {
  if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) {
    throw currencyAmountError("MARKETPLACE_CURRENCY_CODE_INVALID");
  }
  if (!Number.isInteger(fractionDigits) || fractionDigits < 0 || fractionDigits > 3) {
    throw currencyAmountError("MARKETPLACE_CURRENCY_SCALE_INVALID");
  }
  return Object.freeze({ currency, fractionDigits });
}

function requireMinorAmount(amountMinor, { allowZero = true } = {}) {
  let value;
  if (typeof amountMinor === "bigint") {
    value = amountMinor;
  } else if (typeof amountMinor === "string" && /^(0|[1-9][0-9]*)$/.test(amountMinor)) {
    value = BigInt(amountMinor);
  } else {
    throw currencyAmountError("MARKETPLACE_MINOR_AMOUNT_INVALID");
  }
  if (value < 0n || (!allowZero && value === 0n)) {
    throw currencyAmountError("MARKETPLACE_MINOR_AMOUNT_INVALID");
  }
  return value;
}

function parseMajorToMinor({ amount, currency, fractionDigits } = {}) {
  requireCurrencyScale({ currency, fractionDigits });
  if (typeof amount !== "string" || !/^(0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(amount)) {
    throw currencyAmountError("MARKETPLACE_MAJOR_AMOUNT_INVALID");
  }
  const parts = amount.split(".");
  const fraction = parts[1] || "";
  if (fraction.length > fractionDigits) {
    throw currencyAmountError("MARKETPLACE_MAJOR_AMOUNT_PRECISION_INVALID");
  }
  const scale = 10n ** BigInt(fractionDigits);
  const minor = BigInt(parts[0]) * scale + BigInt((fraction + "0".repeat(fractionDigits)).slice(0, fractionDigits) || "0");
  return minor.toString();
}

function formatMinorToMajor({ amountMinor, currency, fractionDigits } = {}) {
  requireCurrencyScale({ currency, fractionDigits });
  const minor = requireMinorAmount(amountMinor);
  if (fractionDigits === 0) return minor.toString();
  const scale = 10n ** BigInt(fractionDigits);
  return `${minor / scale}.${(minor % scale).toString().padStart(fractionDigits, "0")}`;
}

module.exports = Object.freeze({
  requireCurrencyScale,
  requireMinorAmount,
  parseMajorToMinor,
  formatMinorToMajor,
});
