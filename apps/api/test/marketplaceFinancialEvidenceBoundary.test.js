"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  requireVerifiedFinancialEvidence,
} = require(
  "../src/modules/marketplace/marketplaceFinancialEvidenceBoundary"
);

function expectDenied(value, code) {
  assert.throws(
    () => requireVerifiedFinancialEvidence(value),
    error => error?.code === code
  );
}

test("missing evidence is rejected", () => {
  expectDenied(
    undefined,
    "MARKETPLACE_FINANCIAL_EVIDENCE_REQUIRED"
  );
  expectDenied(
    null,
    "MARKETPLACE_FINANCIAL_EVIDENCE_REQUIRED"
  );
});

test("seller-recorded POS collection cannot authorize posting", () => {
  expectDenied(
    {
      collectionMode: "SELLER_COLLECTED",
      sellerPaymentRecorded: true,
      externalSettlementVerified: false,
      postingAuthorized: false,
    },
    "MARKETPLACE_FINANCIAL_EVIDENCE_NOT_SETTLED"
  );
});

test("commission assessment is not approval", () => {
  expectDenied(
    {
      assessmentOnly: true,
      commissionPolicyApproved: false,
      postingAuthorized: false,
    },
    "MARKETPLACE_FINANCIAL_EVIDENCE_NOT_SETTLED"
  );
});

test("unapproved commission proposal is rejected", () => {
  expectDenied(
    {
      proposalOnly: true,
    },
    "MARKETPLACE_FINANCIAL_EVIDENCE_NOT_SETTLED"
  );
});

test("client-supplied positive claims cannot grant access", () => {
  expectDenied(
    {
      externalSettlementVerified: true,
      commissionPolicyApproved: true,
      postingAuthorized: true,
    },
    "MARKETPLACE_FINANCIAL_VERIFICATION_NOT_IMPLEMENTED"
  );
});

test("invented provider transaction evidence is rejected", () => {
  expectDenied(
    {
      provider: "flutterwave",
      transactionId: "fictional-123",
      amount: "10000",
      currency: "RWF",
      postingAuthorized: true,
    },
    "MARKETPLACE_FINANCIAL_VERIFICATION_NOT_IMPLEMENTED"
  );
});

test("an arbitrary object cannot authorize posting", () => {
  expectDenied(
    {},
    "MARKETPLACE_FINANCIAL_VERIFICATION_NOT_IMPLEMENTED"
  );
});
