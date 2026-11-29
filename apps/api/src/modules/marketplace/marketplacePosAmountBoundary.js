"use strict";

const { getMarketplaceMarketCandidate } = require("./marketplaceMarketRegistry");
const { requireCurrencyScale, parseMajorToMinor, formatMinorToMajor } = require("./marketplaceCurrencyAmount");

/*
 * Review-only boundary between legacy POS Float records and prospective
 * exact-decimal monetary sources. Does NOT prove that a supplied decimal
 * string came from an authoritative source. No database reads or writes.
 */
function fail(code) { const error = new Error(code); error.code = code; return error; }

function inspectMarketplacePosAmount({
  countryCode, currency, fractionDigits, amount, sourceKind,
  allowZero = true,
} = {}) {
  const candidate = getMarketplaceMarketCandidate(countryCode, currency);
  const scale = requireCurrencyScale({ currency: candidate.currency, fractionDigits });
  if (typeof allowZero !== "boolean") throw fail("MARKETPLACE_POS_BOUNDARY_OPTION_INVALID");

  let decimal;
  if (sourceKind === "LEGACY_FLOAT") {
    if (typeof amount !== "number" || !Number.isSafeInteger(amount) ||
        amount < 0 || Object.is(amount, -0)) {
      throw fail("MARKETPLACE_POS_LEGACY_AMOUNT_NOT_EXACT");
    }
    decimal = amount.toString();
  } else if (sourceKind === "DECIMAL_STRING") {
    if (typeof amount !== "string") {
      throw fail("MARKETPLACE_POS_DECIMAL_EVIDENCE_REQUIRED");
    }
    decimal = amount;
  } else {
    throw fail("MARKETPLACE_POS_SOURCE_KIND_INVALID");
  }

  const minorAmount = parseMajorToMinor({
    amount: decimal, currency: candidate.currency,
    fractionDigits: scale.fractionDigits,
  });
  if (!allowZero && minorAmount === "0") {
    throw fail("MARKETPLACE_POS_ZERO_AMOUNT_NOT_ALLOWED");
  }
  return Object.freeze({
    countryCode: candidate.countryCode,
    currency: candidate.currency,
    fractionDigits: scale.fractionDigits,
    sourceKind,
    amountMinor: minorAmount,
    amountMajor: formatMinorToMajor({
      amountMinor: minorAmount, currency: candidate.currency,
      fractionDigits: scale.fractionDigits,
    }),
    candidateOnly: true,
    sourceEvidenceVerified: false,
    moneyPrecisionVerified: false,
    providerCapabilityVerified: false,
    commissionPolicyApproved: false,
    financialOperationsEnabled: false,
    collectionEnabled: false,
    settlementEnabled: false,
    payoutEnabled: false,
    commissionRecognized: false,
    receivableRecorded: false,
    postingAuthorized: false,
  });
}

module.exports = Object.freeze({ inspectMarketplacePosAmount });
