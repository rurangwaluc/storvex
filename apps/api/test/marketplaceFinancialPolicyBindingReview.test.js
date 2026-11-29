"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  reconcileFinancialPolicyBindingReview,
} = require("../src/modules/marketplace/marketplaceFinancialPolicyBindingReview");

function fixture() {
  const policy = {
    id: "policy-1",
    tenantId: "tenant-1",
    version: 1,
    countryCode: "RW",
    currency: "RWF",
    commissionBase: "ITEM_SUBTOTAL",
    rateBps: 500,
    status: "APPROVED",
    approvedAt: new Date("2026-01-01T00:00:00Z"),
    effectiveFrom: new Date("2026-01-02T00:00:00Z"),
    approvedByPlatformUserId: "owner-1",
  };

  const event = {
    id: "event-1",
    tenantId: "tenant-1",
    requestId: "request-1",
    countryCode: "RW",
    currency: "RWF",
    status: "POSTED",
    postedAt: new Date("2026-01-04T00:00:00Z"),
    sourceSnapshot: {
      tenantId: "tenant-1",
      requestId: "request-1",
      commissionPolicyId: "policy-1",
      commissionPolicyVersion: 1,
      sellerPayableAccountCode: "TEST_PAYABLE",
      countryCode: "RW",
      currency: "RWF",
      commissionBase: "ITEM_SUBTOTAL",
      rateBps: 500,
    },
  };

  const tx = {
    marketplaceCommissionPolicy: {
      async findMany(query) {
        if (query.where.tenantId !== "tenant-1") {
          return [];
        }

        if (
          policy.effectiveFrom.getTime() >
          query.where.effectiveFrom.lte.getTime()
        ) {
          return [];
        }

        return [policy];
      },
    },
  };

  return {
    tx,
    tenantId: "tenant-1",
    requestId: "request-1",
    effectiveAt: new Date("2026-01-03T00:00:00Z"),
    policy,
    ledgerEvents: [event],
    sellerPayableAccountCode: "TEST_PAYABLE",
  };
}

test("matching resolver and snapshot stay review-only", async () => {
  const result = await reconcileFinancialPolicyBindingReview(
    fixture()
  );

  assert.equal(result.policyResolutionConsistent, true);
  assert.equal(result.reviewOnly, true);
  assert.equal(result.authoritativeEvidenceVerified, false);
  assert.equal(result.settlementApprovalAllowed, false);
  assert.equal(result.payoutAllowed, false);
  assert.equal(result.postingAuthorized, false);
  assert.equal(Object.isFrozen(result), true);
});

test("effective timestamp required", async () => {
  const x = fixture();
  x.effectiveAt = undefined;

  await assert.rejects(
    reconcileFinancialPolicyBindingReview(x),
    /TRUSTED_EFFECTIVE_TIME_REQUIRED/
  );
});

test("different selected policy rejected", async () => {
  const x = fixture();

  x.tx.marketplaceCommissionPolicy.findMany =
    async () => [{...x.policy, id: "policy-2"}];

  await assert.rejects(
    reconcileFinancialPolicyBindingReview(x),
    /POLICY_RESOLUTION_MISMATCH/
  );
});

test("different selected commission rate rejected", async () => {
  const x = fixture();

  x.tx.marketplaceCommissionPolicy.findMany =
    async () => [{...x.policy, rateBps: 600}];

  await assert.rejects(
    reconcileFinancialPolicyBindingReview(x),
    /POLICY_RESOLUTION_MISMATCH/
  );
});

test("policy not effective yet rejected", async () => {
  const x = fixture();

  x.effectiveAt = new Date("2026-01-01T12:00:00Z");

  await assert.rejects(
    reconcileFinancialPolicyBindingReview(x),
    /MARKETPLACE_COMMISSION_POLICY_NOT_APPROVED/
  );
});

test("ambiguous effective policy rejected", async () => {
  const x = fixture();

  x.tx.marketplaceCommissionPolicy.findMany =
    async () => [
      x.policy,
      {...x.policy, id: "policy-2", version: 2},
    ];

  await assert.rejects(
    reconcileFinancialPolicyBindingReview(x),
    /MARKETPLACE_COMMISSION_POLICY_EFFECTIVE_DATE_CONFLICT/
  );
});

test("incorrect ledger snapshot rejected", async () => {
  const x = fixture();

  x.ledgerEvents[0].sourceSnapshot.commissionPolicyVersion = 2;

  await assert.rejects(
    reconcileFinancialPolicyBindingReview(x),
    /snapshot mismatch/
  );
});

test("cross-tenant policy rejected", async () => {
  const x = fixture();

  x.policy.tenantId = "tenant-2";

  await assert.rejects(
    reconcileFinancialPolicyBindingReview(x),
    /MARKETPLACE_COMMISSION_POLICY_RECORD_INVALID/
  );
});

test("missing transaction rejected", async () => {
  const x = fixture();
  x.tx = null;

  await assert.rejects(
    reconcileFinancialPolicyBindingReview(x),
    /FINANCIAL_TRANSACTION_REQUIRED/
  );
});
