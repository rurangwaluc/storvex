"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  bindFinancialEvidenceDraft,
} = require("../src/modules/marketplace/marketplaceFinancialEvidenceBindingDraft");

function fixture() {
  const policy = {
    id: "policy-a",
    tenantId: "tenant-a",
    version: 1,
    countryCode: "RW",
    currency: "RWF",
    commissionBase: "ITEM_SUBTOTAL",
    rateBps: 500,
    status: "APPROVED",
    approvedAt: new Date("2026-01-01T00:00:00Z"),
    effectiveFrom: new Date("2026-01-02T00:00:00Z"),
    approvedByPlatformUserId: "platform-owner-a",
  };

  const event = {
    id: "event-a",
    tenantId: "tenant-a",
    requestId: "request-a",
    currency: "RWF",
    countryCode: "RW",
    status: "POSTED",
    postedAt: new Date("2026-01-03T00:00:00Z"),
    sourceSnapshot: {
      tenantId: "tenant-a",
      requestId: "request-a",
      commissionPolicyId: "policy-a",
      commissionPolicyVersion: 1,
      sellerPayableAccountCode: "TEST_ONLY_PAYABLE",
      currency: "RWF",
      countryCode: "RW",
      commissionBase: "ITEM_SUBTOTAL",
      rateBps: 500,
    },
  };

  return {
    tenantId: "tenant-a",
    requestId: "request-a",
    sellerPayableAccountCode: "TEST_ONLY_PAYABLE",
    policy,
    ledgerEvents: [event],
  };
}

function rejects(change, expected) {
  const input = fixture();
  change(input);

  assert.throws(
    () => bindFinancialEvidenceDraft(input),
    expected
  );
}

test("consistent binding remains review-only", () => {
  const result = bindFinancialEvidenceDraft(fixture());

  assert.equal(result.structuralBindingVerified, true);
  assert.equal(result.checkedLedgerEventCount, 1);
  assert.equal(result.authoritativeEvidenceVerified, false);
  assert.equal(result.settlementApprovalAllowed, false);
  assert.equal(result.payoutAllowed, false);
  assert.equal(Object.isFrozen(result), true);
});

test("cross-tenant policy rejected", () => {
  rejects(
    x => { x.policy.tenantId = "tenant-b"; },
    /approved policy mismatch/
  );
});

test("cross-request snapshot rejected", () => {
  rejects(
    x => { x.ledgerEvents[0].sourceSnapshot.requestId = "request-b"; },
    /snapshot mismatch/
  );
});

test("unapproved policy rejected", () => {
  rejects(
    x => { x.policy.status = "DRAFT"; },
    /approved policy mismatch/
  );
});

test("different policy version rejected", () => {
  rejects(
    x => { x.ledgerEvents[0].sourceSnapshot.commissionPolicyVersion = 2; },
    /snapshot mismatch/
  );
});

test("different policy identity rejected", () => {
  rejects(
    x => { x.ledgerEvents[0].sourceSnapshot.commissionPolicyId = "other"; },
    /snapshot mismatch/
  );
});

test("different payable account rejected", () => {
  rejects(
    x => { x.ledgerEvents[0].sourceSnapshot.sellerPayableAccountCode = "OTHER"; },
    /snapshot mismatch/
  );
});

test("different commission rate rejected", () => {
  rejects(
    x => { x.ledgerEvents[0].sourceSnapshot.rateBps = 900; },
    /snapshot mismatch/
  );
});

test("missing snapshot rejected", () => {
  rejects(
    x => { x.ledgerEvents[0].sourceSnapshot = null; },
    /snapshot missing/
  );
});

test("event before effective policy date rejected", () => {
  rejects(
    x => { x.ledgerEvents[0].postedAt = new Date("2026-01-01T00:00:00Z"); },
    /predates policy effectiveness/
  );
});

test("policy effective before approval rejected", () => {
  rejects(
    x => { x.policy.effectiveFrom = new Date("2025-12-31T00:00:00Z"); },
    /effective before approval/
  );
});

test("duplicate ledger event rejected", () => {
  rejects(
    x => { x.ledgerEvents.push({...x.ledgerEvents[0]}); },
    /duplicate ledger event/
  );
});

test("cross-tenant posted event rejected", () => {
  rejects(
    x => { x.ledgerEvents[0].tenantId = "tenant-b"; },
    /ledger scope mismatch/
  );
});

test("draft event rejected", () => {
  rejects(
    x => { x.ledgerEvents[0].status = "DRAFT"; },
    /ledger scope mismatch/
  );
});

test("missing approved timestamp rejected", () => {
  rejects(
    x => { x.policy.approvedAt = null; },
    /approvedAt invalid/
  );
});

test("no ledger evidence rejected", () => {
  rejects(
    x => { x.ledgerEvents = []; },
    /posted ledger events required/
  );
});
