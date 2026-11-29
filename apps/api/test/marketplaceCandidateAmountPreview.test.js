"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  getCandidateCurrencyPreviewScale: scale,
  previewCandidateMajorAmount: preview,
} = require("../src/modules/marketplace/marketplaceCandidateAmountPreview");
const { requireMoneyPolicy } = require("../src/modules/marketplace/marketplaceMoney");
const pairs = [
  ["RW", "RWF"], ["UG", "UGX"], ["KE", "KES"],
  ["TZ", "TZS"], ["GH", "GHS"], ["NG", "NGN"],
];
for (const [countryCode, currency] of pairs) {
  test(`candidate ${countryCode}/${currency} can preview but cannot authorize`, () => {
    const value = scale(countryCode, currency);
    assert.equal(value.countryCode, countryCode);
    assert.equal(value.currency, currency);
    assert.equal(Object.isFrozen(value), true);
    assert.equal(value.metadataSource, "RUNTIME_INTL_CURRENCY_DEFAULT");
    assert.equal(value.moneyPrecisionVerified, false);
    assert.equal(value.financialOperationsEnabled, false);
    assert.equal(value.postingAuthorized, false);
    const amount = preview({ countryCode, currency, amount: "123" });
    assert.equal(amount.previewOnly, true);
    assert.equal(amount.amountMinor, (123n * 10n ** BigInt(value.fractionDigits)).toString());
    assert.equal(Object.isFrozen(amount), true);
    for (const flag of [
      "collectionEnabled", "ledgerPostingEnabled", "settlementEnabled",
      "payoutEnabled", "commissionRecognized", "receivableRecorded",
      "externalSettlementVerified", "commissionPolicyApproved",
    ]) assert.equal(amount[flag], false);
  });
}
test("rejects wrong country/currency pair and unknown country", () => {
  assert.throws(() => scale("UG", "KES"), /CANDIDATE_UNSUPPORTED/);
  assert.throws(() => scale("ZZ", "ZZZ"), /CANDIDATE_UNSUPPORTED/);
});
test("rejects noncanonical country or currency", () => {
  assert.throws(() => scale("ke", "KES"), /IDENTITY_INVALID/);
  assert.throws(() => scale("KE", "kes"), /IDENTITY_INVALID/);
});
test("scale is derived from metadata, not caller fractionDigits", () => {
  const a = scale("KE", "KES");
  const b = preview({ countryCode: "KE", currency: "KES", amount: "1", fractionDigits: 0 });
  assert.equal(b.fractionDigits, a.fractionDigits);
  assert.equal(b.amountMinor, (10n ** BigInt(a.fractionDigits)).toString());
});
test("rejects floating point and noncanonical major amounts", () => {
  for (const amount of [1, 1.25, -1, "1e3", "01", "-1", " 1", "1,000"]) {
    assert.throws(() => preview({ countryCode: "KE", currency: "KES", amount }));
  }
});
test("rejects precision exceeding runtime currency metadata", () => {
  const s = scale("KE", "KES");
  const amount = `1.${"1".repeat(s.fractionDigits + 1)}`;
  assert.throws(() => preview({ countryCode: "KE", currency: "KES", amount }), /PRECISION_INVALID/);
});
test("large values stay exact without JavaScript Number amounts", () => {
  const amount = "90071992547409930000";
  const s = scale("GH", "GHS");
  const result = preview({ countryCode: "GH", currency: "GHS", amount });
  assert.equal(result.amountMinor, (BigInt(amount) * 10n ** BigInt(s.fractionDigits)).toString());
});
test("candidate preview does not activate legacy money policy", () => {
  preview({ countryCode: "KE", currency: "KES", amount: "100" });
  assert.throws(() => requireMoneyPolicy("KE", "KES"), /MARKETPLACE_MONEY_MARKET_UNSUPPORTED/);
  assert.equal(requireMoneyPolicy("RW", "RWF").currency, "RWF");
});
