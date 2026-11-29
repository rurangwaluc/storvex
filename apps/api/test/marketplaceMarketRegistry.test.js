"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { getMarketplaceMarketCandidate: candidate } = require(
  "../src/modules/marketplace/marketplaceMarketRegistry"
);
const { requireMoneyPolicy } = require(
  "../src/modules/marketplace/marketplaceMoney"
);
const examples = [
  ["RW", "RWF"], ["UG", "UGX"], ["KE", "KES"],
  ["TZ", "TZS"], ["GH", "GHS"], ["NG", "NGN"],
];
for (const [country, currency] of examples) {
  test(`candidate ${country}/${currency} is review-only and immutable`, () => {
    const value = candidate(country, currency);
    assert.equal(value.countryCode, country);
    assert.equal(value.currency, currency);
    assert.equal(value.candidateOnly, true);
    assert.equal(Object.isFrozen(value), true);
    for (const field of [
      "financialOperationsEnabled", "collectionEnabled", "ledgerPostingEnabled",
      "settlementEnabled", "payoutEnabled", "moneyPrecisionVerified",
      "providerCapabilityVerified", "commissionPolicyApproved"
    ]) assert.equal(value[field], false);
  });
}
test("wrong country/currency pairing fails closed", () => {
  assert.throws(() => candidate("UG", "KES"), /CANDIDATE_UNSUPPORTED/);
});
test("unknown market fails closed", () => {
  assert.throws(() => candidate("ZZ", "ZZZ"), /CANDIDATE_UNSUPPORTED/);
});
test("noncanonical identities fail closed", () => {
  for (const args of [["ug", "UGX"], ["UG", "ugx"], ["UG ", "UGX"], [null, "UGX"], ["UG", null]]) {
    assert.throws(() => candidate(...args), /IDENTITY_INVALID/);
  }
});
test("candidate registry does not activate legacy market money policy", () => {
  candidate("KE", "KES");
  assert.throws(() => requireMoneyPolicy("KE", "KES"), /MARKETPLACE_MONEY_MARKET_UNSUPPORTED/);
  assert.equal(requireMoneyPolicy("RW", "RWF").currency, "RWF");
});
test("candidate objects cannot mutate underlying records", () => {
  const a = candidate("UG", "UGX");
  assert.throws(() => { a.currency = "KES"; }, TypeError);
  assert.equal(candidate("UG", "UGX").currency, "UGX");
});
