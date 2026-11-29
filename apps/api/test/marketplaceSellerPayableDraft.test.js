"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { calculateSellerPayableDraft } =
  require("../src/modules/marketplace/marketplaceSellerPayableDraft");

const policy = {
  tenantId: "seller-a",
  currency: "RWF",
  status: "APPROVED",
  approvedAt: "synthetic",
  approvedByPlatformUserId: "synthetic-owner",
};

function entry(accountCode, side, amount, tenantId = "seller-a") {
  return { tenantId, accountCode, side, amount };
}

function event(id, entries, overrides = {}) {
  return {
    id,
    tenantId: "seller-a",
    currency: "RWF",
    status: "POSTED",
    postedAt: "synthetic",
    entries,
    ...overrides,
  };
}

const credit = event("credit", [
  entry("SELLER_PAYABLE_TEST", "CREDIT", 900n),
  entry("CLEARING_TEST", "DEBIT", 900n),
]);

const debit = event("debit", [
  entry("SELLER_PAYABLE_TEST", "DEBIT", 300n),
  entry("CLEARING_TEST", "CREDIT", 300n),
]);

function calculate(overrides = {}) {
  return calculateSellerPayableDraft({
    tenantId: "seller-a",
    currency: "RWF",
    policy,
    ledgerEvents: [credit, debit],
    sellerPayableAccountCode: "SELLER_PAYABLE_TEST",
    ...overrides,
  });
}

test("exact posted ledger balance", () => {
  const result = calculate();
  assert.equal(result.payable, 600n);
  assert.equal(result.evidenceEventCount, 2);
  assert.equal(result.reviewOnly, true);
  assert.equal(result.settlementApprovalAllowed, false);
  assert.equal(result.payoutAllowed, false);
});

test("draft policy denied", () => {
  assert.throws(
    () => calculate({policy:{...policy,status:"DRAFT"}}),
    /Approved policy/
  );
});

test("cross-tenant policy denied", () => {
  assert.throws(
    () => calculate({policy:{...policy,tenantId:"seller-b"}}),
    /Approved policy/
  );
});

test("unposted event denied", () => {
  assert.throws(
    () => calculate({ledgerEvents:[
      event("draft",credit.entries,{status:"DRAFT"})
    ]}),
    /Invalid posted/
  );
});

test("cross-tenant event denied", () => {
  assert.throws(
    () => calculate({ledgerEvents:[
      event("other",credit.entries,{tenantId:"seller-b"})
    ]}),
    /Invalid posted/
  );
});

test("cross-tenant entry denied", () => {
  assert.throws(
    () => calculate({ledgerEvents:[
      event("other",[
        entry("SELLER_PAYABLE_TEST","CREDIT",100n,"seller-b"),
        entry("CLEARING_TEST","DEBIT",100n),
      ])
    ]}),
    /Cross-tenant/
  );
});

test("unbalanced event denied", () => {
  assert.throws(
    () => calculate({ledgerEvents:[
      event("bad",[
        entry("SELLER_PAYABLE_TEST","CREDIT",100n),
        entry("CLEARING_TEST","DEBIT",99n)
      ])
    ]}),
    /Unbalanced/
  );
});

test("duplicate event denied", () => {
  assert.throws(
    () => calculate({ledgerEvents:[credit,credit]}),
    /Invalid posted/
  );
});

test("floating-point amount denied", () => {
  assert.throws(
    () => calculate({ledgerEvents:[
      event("float",[
        entry("SELLER_PAYABLE_TEST","CREDIT",100.5),
        entry("CLEARING_TEST","DEBIT",100.5),
      ])
    ]}),
    /exact-money/
  );
});

test("negative payable denied", () => {
  assert.throws(
    () => calculate({ledgerEvents:[debit]}),
    /Invalid seller payable/
  );
});

test("empty ledger denied", () => {
  assert.throws(
    () => calculate({ledgerEvents:[]}),
    /Posted ledger evidence/
  );
});

test("missing account mapping denied", () => {
  assert.throws(
    () => calculate({sellerPayableAccountCode:""}),
    /account mapping/
  );
});

test("BIGINT overflow denied", () => {
  assert.throws(
    () => calculate({ledgerEvents:[
      event("overflow",[
        entry("SELLER_PAYABLE_TEST","CREDIT",1n<<63n),
        entry("CLEARING_TEST","DEBIT",1n<<63n)
      ])
    ]}),
    /exact-money/
  );
});
