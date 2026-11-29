"use strict";

const { getMarketplaceMarketCandidate } = require("./marketplaceMarketRegistry");
const {
  parseMajorToMinor,
  formatMinorToMajor,
} = require("./marketplaceCurrencyAmount");

/*
 * Candidate-only financial amount preview.
 * Uses the runtime Intl ISO-style currency default fraction metadata.
 * Runtime metadata is descriptive; it DOES NOT verify provider precision,
 * operational settlement rules, legal support, or commission policy.
 * No database, networking, financial posting, or payment actions.
 */
function error(code) {
  const e = new Error(code);
  e.code = code;
  return e;
}

function getCandidateCurrencyPreviewScale(countryCode, currency) {
  const market = getMarketplaceMarketCandidate(countryCode, currency);
  let resolved;
  try {
    resolved = new Intl.NumberFormat("en", {
      style: "currency",
      currency: market.currency,
      currencyDisplay: "code",
      useGrouping: false,
    }).resolvedOptions();
  } catch {
    throw error("MARKETPLACE_CANDIDATE_SCALE_UNAVAILABLE");
  }
  const digits = resolved.minimumFractionDigits;
  if (
    resolved.currency !== market.currency ||
    !Number.isInteger(digits) || digits < 0 || digits > 3 ||
    resolved.maximumFractionDigits !== digits
  ) {
    throw error("MARKETPLACE_CANDIDATE_SCALE_UNAVAILABLE");
  }
  return Object.freeze({
    countryCode: market.countryCode,
    currency: market.currency,
    fractionDigits: digits,
    metadataSource: "RUNTIME_INTL_CURRENCY_DEFAULT",
    candidateOnly: true,
    moneyPrecisionVerified: false,
    providerCapabilityVerified: false,
    financialOperationsEnabled: false,
    commissionPolicyApproved: false,
    postingAuthorized: false,
  });
}

function previewCandidateMajorAmount({ countryCode, currency, amount } = {}) {
  const scale = getCandidateCurrencyPreviewScale(countryCode, currency);
  const minor = parseMajorToMinor({
    amount, currency: scale.currency, fractionDigits: scale.fractionDigits,
  });
  return Object.freeze({
    ...scale,
    majorAmount: formatMinorToMajor({
      amountMinor: minor, currency: scale.currency,
      fractionDigits: scale.fractionDigits,
    }),
    amountMinor: minor,
    previewOnly: true,
    externalSettlementVerified: false,
    commissionRecognized: false,
    receivableRecorded: false,
    collectionEnabled: false,
    ledgerPostingEnabled: false,
    settlementEnabled: false,
    payoutEnabled: false,
  });
}

module.exports = Object.freeze({
  getCandidateCurrencyPreviewScale,
  previewCandidateMajorAmount,
});
