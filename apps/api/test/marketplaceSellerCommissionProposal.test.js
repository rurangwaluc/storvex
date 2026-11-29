"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  prepareSellerCommissionProposal,
} = require(
  "../src/modules/marketplace/marketplaceSellerCommissionProposal"
);

function proposal(overrides = {}) {
  return prepareSellerCommissionProposal({
    tenantId: "seller-a",
    requestId: "order-001",
    eventReference: "COMMISSION_PROPOSAL_001",
    countryCode: "RW",
    currency: "RWF",
    grossAmount: "10000",
    commissionableAmount: "8000",
    rateBps: 250,
    policyReference: "TEST_ONLY_POLICY",
    ...overrides,
  });
}

test("seller-collected proposal calculates explicit commission", () => {
  const result = proposal();

  assert.equal(result.commissionAmount, "200");
  assert.equal(result.sellerProceeds, "9800");
  assert.equal(result.grossAmount, "10000");
  assert.equal(result.commissionableAmount, "8000");
});

test("seller-collected money is not classified as platform-held", () => {
  const result = proposal();

  assert.equal(result.platformFundsHeld, "0");
  assert.equal(result.collectionMode, "SELLER_COLLECTED");
});

test("proposal does not recognize revenue or create seller debt", () => {
  const result = proposal();

  assert.equal(result.proposalOnly, true);
  assert.equal(result.commissionRecognized, false);
  assert.equal(result.receivableRecorded, false);
  assert.equal(result.postingAuthorized, false);
});

test("commission rate must be supplied explicitly", () => {
  assert.throws(
    () => proposal({ rateBps: undefined }),
    /MARKETPLACE_COMMISSION_RATE_INVALID/
  );
});

test("policy reference must be supplied explicitly", () => {
  assert.throws(
    () => proposal({ policyReference: undefined }),
    /MARKETPLACE_COMMISSION_POLICY_REQUIRED/
  );
});

test("commission base cannot exceed gross amount", () => {
  assert.throws(
    () => proposal({
      grossAmount: "1000",
      commissionableAmount: "1001",
    })
  );
});

test("zero commission stays explicit and unposted", () => {
  const result = proposal({ rateBps: 0 });

  assert.equal(result.commissionAmount, "0");
  assert.equal(result.postingAuthorized, false);
});

test("unsupported countries remain disabled", () => {
  assert.throws(
    () => proposal({
      countryCode: "KE",
      currency: "KES",
    })
  );
});

test("missing seller, order and event identities are rejected", () => {
  assert.throws(
    () => proposal({ tenantId: "" }),
    /MARKETPLACE_COMMISSION_TENANT_INVALID/
  );

  assert.throws(
    () => proposal({ requestId: "" }),
    /MARKETPLACE_COMMISSION_REQUEST_INVALID/
  );

  assert.throws(
    () => proposal({ eventReference: "" }),
    /MARKETPLACE_COMMISSION_EVENT_REFERENCE_INVALID/
  );
});

test("large RWF amounts retain exact precision", () => {
  const result = proposal({
    grossAmount: "90071992547409930000",
    commissionableAmount: "90071992547409930000",
    rateBps: 100,
  });

  assert.equal(
    result.commissionAmount,
    "900719925474099300"
  );
});

test("proposal result is immutable", () => {
  assert.ok(Object.isFrozen(proposal()));
});
