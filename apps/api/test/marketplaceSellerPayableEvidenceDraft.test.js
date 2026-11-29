"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  calculateRequestPayableDraft,
} = require(
  "../src/modules/marketplace/marketplaceSellerPayableEvidenceDraft"
);

const policy = {
  tenantId: "seller-a",
  currency: "RWF",
  countryCode: "RW",
  commissionBase: "ITEM_SUBTOTAL",
  version: 1,
  rateBps: 500,
  status: "APPROVED",
  approvedAt: "synthetic",
  approvedByPlatformUserId: "synthetic-owner",
};

const events = [
  {
    id: "event-1",
    eventReference: "ref-1",
    tenantId: "seller-a",
    requestId: "order-a",
    currency: "RWF",
    status: "POSTED",
    postedAt: "synthetic",
    entries: [
      {
        id: "entry-1",
        eventId: "event-1",
        tenantId: "seller-a",
        accountCode: "SELLER_PAYABLE_TEST",
        side: "CREDIT",
        amount: 900n,
      },
      {
        id: "entry-2",
        eventId: "event-1",
        tenantId: "seller-a",
        accountCode: "CLEARING_TEST",
        side: "DEBIT",
        amount: 900n,
      },
    ],
  },
];

const clone = () => structuredClone(events);

function calculate(changes = {}) {
  return calculateRequestPayableDraft({
    tenantId: "seller-a",
    requestId: "order-a",
    currency: "RWF",
    policy,
    ledgerEvents: clone(),
    sellerPayableAccountCode: "SELLER_PAYABLE_TEST",
    ...changes,
  });
}

test("exact payable remains review-only", () => {
  const result = calculate();

  assert.equal(result.payable, 900n);
  assert.equal(result.evidenceEntryCount, 2);
  assert.equal(result.requestId, "order-a");
  assert.equal(result.authoritativeEvidenceVerified, false);
  assert.equal(result.settlementApprovalAllowed, false);
  assert.equal(result.payoutAllowed, false);
});

test("wrong request rejected", () => {
  assert.throws(
    () => calculate({requestId: "order-b"}),
    /request binding mismatch/
  );
});

test("wrong tenant rejected", () => {
  assert.throws(
    () => calculate({tenantId: "seller-b"}),
    /request binding mismatch/
  );
});

test("wrong entry parent rejected", () => {
  const changed = clone();
  changed[0].entries[0].eventId = "other-event";

  assert.throws(
    () => calculate({ledgerEvents: changed}),
    /parent binding mismatch/
  );
});

test("duplicate entry IDs rejected", () => {
  const changed = clone();
  changed[0].entries[1].id = "entry-1";

  assert.throws(
    () => calculate({ledgerEvents: changed}),
    /Duplicate ledger entry/
  );
});

test("missing event reference rejected", () => {
  const changed = clone();
  changed[0].eventReference = "";

  assert.throws(
    () => calculate({ledgerEvents: changed}),
    /eventReference required/
  );
});

test("draft ledger rejected", () => {
  const changed = clone();
  changed[0].status = "DRAFT";

  assert.throws(
    () => calculate({ledgerEvents: changed}),
    /request binding mismatch/
  );
});

test("invalid commission rate rejected", () => {
  assert.throws(
    () => calculate({policy: {...policy, rateBps: 10001}}),
    /Invalid commission policy/
  );
});

test("invalid commission version rejected", () => {
  assert.throws(
    () => calculate({policy: {...policy, version: 0}}),
    /Invalid commission policy/
  );
});

test("unsupported commission basis rejected", () => {
  assert.throws(
    () => calculate({
      policy: {...policy, commissionBase: "UNVERIFIED_TOTAL"},
    }),
    /Invalid commission policy/
  );
});

test("floating-point entry rejected", () => {
  const changed = clone();
  changed[0].entries[0].amount = 900.5;

  assert.throws(
    () => calculate({ledgerEvents: changed}),
    /exact-money/
  );
});

test("empty evidence rejected", () => {
  assert.throws(
    () => calculate({ledgerEvents: []}),
    /Posted ledger events/
  );
});
