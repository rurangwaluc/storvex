"use strict";

/*
 * Expansion candidate directory, NOT an authorization policy.
 * Currency ISO codes describe candidate seller-market associations.
 * Precision and processor capabilities must be verified independently.
 * No candidate grants access to collection, posting, settlement or payouts.
 */
const CANDIDATES = Object.freeze({
  RW: Object.freeze({ countryCode: "RW", currency: "RWF" }),
  UG: Object.freeze({ countryCode: "UG", currency: "UGX" }),
  KE: Object.freeze({ countryCode: "KE", currency: "KES" }),
  TZ: Object.freeze({ countryCode: "TZ", currency: "TZS" }),
  GH: Object.freeze({ countryCode: "GH", currency: "GHS" }),
  NG: Object.freeze({ countryCode: "NG", currency: "NGN" }),
});

function getMarketplaceMarketCandidate(countryCode, currency) {
  if (!/^[A-Z]{2}$/.test(countryCode || "") ||
      !/^[A-Z]{3}$/.test(currency || "")) {
    throw new Error("MARKETPLACE_MARKET_IDENTITY_INVALID");
  }
  const candidate = Object.hasOwn(CANDIDATES, countryCode)
    ? CANDIDATES[countryCode] : null;
  if (!candidate || candidate.currency !== currency) {
    throw new Error("MARKETPLACE_MARKET_CANDIDATE_UNSUPPORTED");
  }
  return Object.freeze({
    ...candidate,
    candidateOnly: true,
    financialOperationsEnabled: false,
    collectionEnabled: false,
    ledgerPostingEnabled: false,
    settlementEnabled: false,
    payoutEnabled: false,
    moneyPrecisionVerified: false,
    providerCapabilityVerified: false,
    commissionPolicyApproved: false,
  });
}

module.exports = Object.freeze({ getMarketplaceMarketCandidate });
