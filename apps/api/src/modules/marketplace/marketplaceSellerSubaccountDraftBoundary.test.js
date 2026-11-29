"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  prepareSellerSubaccountDraft: prepare
} = require("./marketplaceSellerSubaccountDraftBoundary");

const owner = () => ({
  accountId: "account_123",
  membershipId: "membership_123",
  tenantId: "tenant_123"
});

const tenant = () => ({
  id: "tenant_123",
  status: "ACTIVE",
  countryCode: "RW",
  currencyCode: "RWF"
});

function denied(input) {
  assert.throws(
    () => prepare(input),
    /MARKETPLACE_SELLER_SUBACCOUNT_DRAFT_DENIED/
  );
}

test("authenticated owner prepares review-only draft", () => {
  const result = prepare({
    owner: owner(),
    tenant: tenant(),
    body: {}
  });

  assert.equal(result.status, "DRAFT");
  assert.equal(result.tenantId, "tenant_123");
  assert.equal(result.provider, "FLUTTERWAVE");
  assert.equal(result.providerSubaccountId, null);
  assert.equal(result.settlementFingerprint, null);
  assert.equal(result.verificationEvidenceId, null);
  assert.equal(result.splitCheckoutEnabled, false);
  assert.equal(result.payoutEnabled, false);
  assert.equal(result.financialOperationsEnabled, false);
  assert.equal(result.persistenceAuthorized, false);
  assert.equal(result.registrationAuthorized, false);
  assert.equal(result.reviewOnly, true);
  assert.equal(Object.isFrozen(result), true);
});

test("missing owner denied", () =>
  denied({tenant: tenant()}));

test("missing membership denied", () =>
  denied({
    owner: {...owner(), membershipId: ""},
    tenant: tenant()
  }));

test("cross-tenant owner denied", () =>
  denied({
    owner: owner(),
    tenant: {...tenant(), id: "tenant_other"}
  }));

test("inactive tenant denied", () =>
  denied({
    owner: owner(),
    tenant: {...tenant(), status: "SUSPENDED"}
  }));

test("wrong currency denied", () =>
  denied({
    owner: owner(),
    tenant: {...tenant(), currencyCode: "USD"}
  }));

test("unsupported country denied", () =>
  denied({
    owner: owner(),
    tenant: {...tenant(), countryCode: "KE"}
  }));

for (const [name, body] of [
  ["browser tenant override", {tenantId: "tenant_other"}],
  ["browser owner override", {accountId: "account_other"}],
  ["browser provider ID", {providerSubaccountId: "RS_FAKE"}],
  ["browser verified status", {status: "VERIFIED"}],
  ["browser split activation", {splitCheckoutEnabled: true}],
  ["browser payout activation", {payoutEnabled: true}],
  ["browser financial activation", {financialOperationsEnabled: true}],
  ["browser fingerprint", {settlementFingerprint: "fake"}],
  ["array request", []],
  ["null request", null]
]) {
  test(`rejects ${name}`, () =>
    denied({owner: owner(), tenant: tenant(), body}));
}

test("no browser body is permitted", () => {
  const result = prepare({
    owner: owner(),
    tenant: tenant()
  });
  assert.equal(result.reviewOnly, true);
});
