"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  assessSellerCollectedCommission,
} = require("../src/modules/marketplace/marketplaceCommissionAssessment");

const DATE = new Date("2026-10-28T10:00:00Z");

function fixture({
  contextTenant = "seller-a",
  order = {},
  sale = {},
  payments,
  refund = null,
} = {}) {
  const reads = [];
  const writes = [];
  const tx = {
    async $queryRaw() {
      reads.push("tenant-context");
      return [{ tenant_id: contextTenant }];
    },
    marketplaceRequest: {
      async findFirst(query) {
        reads.push(["order", query]);
        return {
          id: "order-a",
          tenantId: "seller-a",
          status: "COMPLETED",
          paymentMethod: "CASH_ON_DELIVERY",
          saleId: "sale-a",
          completedAt: DATE,
          currency: "RWF",
          sellerCountryCode: "RW",
          ...order,
        };
      },
    },
    sale: {
      async findFirst(query) {
        reads.push(["sale", query]);
        return {
          id: "sale-a",
          tenantId: "seller-a",
          isDraft: false,
          isCancelled: false,
          draftSource: "MARKETPLACE",
          finalizedAt: DATE,
          status: "PAID",
          total: 10000,
          amountPaid: 10000,
          balanceDue: 0,
          refundedTotal: 0,
          ...sale,
        };
      },
    },
    saleRefund: {
      async findFirst(query) {
        reads.push(["refund", query]);
        return refund;
      },
    },
    salePayment: {
      async findMany(query) {
        reads.push(["payments", query]);
        return payments === undefined
          ? [{
              id: "payment-a",
              saleId: "sale-a",
              tenantId: "seller-a",
              amount: 10000,
              method: "CASH",
            }]
          : payments;
      },
    },
    marketplaceFinancialEvent: {
      async create() {
        writes.push("event-create");
        throw new Error("NO_WRITES_ALLOWED");
      },
    },
  };
  return { tx, reads, writes };
}

function input(tx, overrides = {}) {
  return {
    tx,
    tenantId: "seller-a",
    requestId: "order-a",
    eventReference: "TEST_REVIEW_EVENT_001",
    countryCode: "RW",
    currency: "RWF",
    grossAmount: "10000",
    commissionableAmount: "8000",
    rateBps: 250, // test-only rate; not an approved policy
    policyReference: "TEST_ONLY_POLICY",
    ...overrides,
  };
}

async function assess(options = {}, overrides = {}) {
  const f = fixture(options);
  const result = await assessSellerCollectedCommission(
    input(f.tx, overrides)
  );
  return { ...f, result };
}

test("combines eligibility, recorded payment and explicit proposal", async () => {
  const { result, reads, writes } = await assess();
  assert.equal(result.tenantId, "seller-a");
  assert.equal(result.requestId, "order-a");
  assert.equal(result.saleId, "sale-a");
  assert.equal(result.recordedGrossAmount, "10000");
  assert.equal(result.recordedPaymentCount, 1);
  assert.equal(result.proposal.commissionableAmount, "8000");
  assert.equal(result.proposal.commissionAmount, "200");
  assert.equal(result.proposal.sellerProceeds, "9800");
  assert.deepEqual(reads.map((r) => Array.isArray(r) ? r[0] : r), [
    "tenant-context", "order", "sale", "refund", "payments",
  ]);
  assert.deepEqual(writes, []);
});

test("review-only flags never claim settlement, approval or posting", async () => {
  const { result } = await assess();
  assert.equal(result.assessmentOnly, true);
  assert.equal(result.sellerPaymentRecorded, true);
  for (const key of [
    "sellerCollectionVerified",
    "externalSettlementVerified",
    "commissionBaseVerified",
    "commissionPolicyApproved",
    "commissionRecognized",
    "receivableRecorded",
    "postingAuthorized",
  ]) assert.equal(result[key], false, key);
  assert.equal(result.platformFundsHeld, "0");
  assert.equal(result.proposal.platformFundsHeld, "0");
  assert.equal(result.proposal.proposalOnly, true);
  assert.equal(result.proposal.postingAuthorized, false);
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.proposal));
});

test("all financial reads are tenant- and sale-scoped", async () => {
  const { reads } = await assess();
  assert.deepEqual(reads[1][1].where, { id: "order-a", tenantId: "seller-a" });
  assert.deepEqual(reads[2][1].where, { id: "sale-a", tenantId: "seller-a" });
  assert.deepEqual(reads[3][1].where, { saleId: "sale-a", tenantId: "seller-a" });
  assert.deepEqual(reads[4][1].where, { saleId: "sale-a", tenantId: "seller-a" });
});

test("rejects missing transaction", async () => {
  await assert.rejects(
    assessSellerCollectedCommission(input(undefined)),
    /MARKETPLACE_PAYMENT_EVIDENCE_TRANSACTION_REQUIRED/
  );
});

test("rejects mismatched database tenant before order or sale reads", async () => {
  const f = fixture({ contextTenant: "seller-b" });
  await assert.rejects(
    assessSellerCollectedCommission(input(f.tx)),
    /MARKETPLACE_COMMISSION_TENANT_CONTEXT_MISMATCH/
  );
  assert.deepEqual(f.reads, ["tenant-context"]);
});

test("rejects a different requested seller or order", async () => {
  const seller = fixture();
  await assert.rejects(
    assessSellerCollectedCommission(input(seller.tx, { tenantId: "seller-b" })),
    /MARKETPLACE_COMMISSION_TENANT_CONTEXT_MISMATCH/
  );
  const order = fixture();
  await assert.rejects(
    assessSellerCollectedCommission(input(order.tx, { requestId: "order-b" })),
    /MARKETPLACE_COMMISSION_ORDER_NOT_FOUND/
  );
});

test("rejects an order linked to a different sale or seller", async () => {
  for (const order of [{ saleId: "sale-b" }, { tenantId: "seller-b" }]) {
    const f = fixture({ order });
    await assert.rejects(assessSellerCollectedCommission(input(f.tx)));
  }
});

test("rejects incomplete and platform collection orders", async () => {
  for (const order of [
    { status: "REQUESTED" },
    { paymentMethod: "PLATFORM_PREPAID" },
  ]) {
    const f = fixture({ order });
    await assert.rejects(assessSellerCollectedCommission(input(f.tx)));
  }
});

test("rejects cancelled, draft, non-marketplace and unpaid sales", async () => {
  for (const sale of [
    { isCancelled: true },
    { isDraft: true },
    { draftSource: "POS" },
    { status: "UNPAID" },
    { balanceDue: 1000 },
    { amountPaid: 9000 },
  ]) {
    const f = fixture({ sale });
    await assert.rejects(assessSellerCollectedCommission(input(f.tx)));
  }
});

test("rejects any recorded refund", async () => {
  const f = fixture({ refund: { id: "refund-a" } });
  await assert.rejects(
    assessSellerCollectedCommission(input(f.tx)),
    /MARKETPLACE_PAYMENT_EVIDENCE_REFUND_REVIEW_REQUIRED/
  );
});

test("rejects missing, inconsistent or cross-seller payment records", async () => {
  for (const payments of [
    [],
    [{ id: "p", saleId: "sale-a", tenantId: "seller-a", amount: 9999, method: "CASH" }],
    [{ id: "p", saleId: "sale-a", tenantId: "seller-b", amount: 10000, method: "CASH" }],
  ]) {
    const f = fixture({ payments });
    await assert.rejects(assessSellerCollectedCommission(input(f.tx)));
  }
});

test("rejects caller market and currency differing from order evidence", async () => {
  for (const changes of [
    { countryCode: "KE" },
    { currency: "USD" },
    { countryCode: undefined },
    { currency: undefined },
  ]) {
    const f = fixture();
    await assert.rejects(
      assessSellerCollectedCommission(input(f.tx, changes)),
      /MARKETPLACE_ASSESSMENT_MARKET_MISMATCH/
    );
  }
});

test("rejects nonmatching, missing, fractional or unsafe supplied gross", async () => {
  for (const grossAmount of ["9999", "10001", undefined, 10000.5, Number.MAX_SAFE_INTEGER + 1]) {
    const f = fixture();
    await assert.rejects(
      assessSellerCollectedCommission(input(f.tx, { grossAmount })),
      /MARKETPLACE_ASSESSMENT_GROSS_(MISMATCH|INVALID)/
    );
  }
});

test("rejects fractional recorded sale values", async () => {
  const f = fixture({ sale: { total: 10000.5, amountPaid: 10000.5 } });
  await assert.rejects(
    assessSellerCollectedCommission(input(f.tx)),
    /MARKETPLACE_PAYMENT_EVIDENCE_AMOUNT_NOT_EXACT/
  );
});

test("requires an explicit rate, policy, commission base and proposal event", async () => {
  for (const [changes, message] of [
    [{ rateBps: undefined }, /MARKETPLACE_COMMISSION_RATE_INVALID/],
    [{ policyReference: undefined }, /MARKETPLACE_COMMISSION_POLICY_REQUIRED/],
    [{ eventReference: "" }, /MARKETPLACE_COMMISSION_EVENT_REFERENCE_INVALID/],
    [{ commissionableAmount: undefined }, /MARKETPLACE_/],
  ]) {
    const f = fixture();
    await assert.rejects(
      assessSellerCollectedCommission(input(f.tx, changes)),
      message
    );
  }
});

test("rejects commissionable base above recorded sale gross", async () => {
  const f = fixture();
  await assert.rejects(
    assessSellerCollectedCommission(input(f.tx, { commissionableAmount: "10001" }))
  );
});

test("zero rate is explicitly supported only as an unapproved proposal", async () => {
  const { result } = await assess({}, { rateBps: 0 });
  assert.equal(result.proposal.commissionAmount, "0");
  assert.equal(result.commissionPolicyApproved, false);
  assert.equal(result.postingAuthorized, false);
});

test("accepts multiple full recorded payments without claiming settlement", async () => {
  const { result } = await assess({
    payments: [
      { id: "p1", saleId: "sale-a", tenantId: "seller-a", amount: 6000, method: "CASH" },
      { id: "p2", saleId: "sale-a", tenantId: "seller-a", amount: 4000, method: "MOMO" },
    ],
  });
  assert.equal(result.recordedPaymentCount, 2);
  assert.equal(result.externalSettlementVerified, false);
});
