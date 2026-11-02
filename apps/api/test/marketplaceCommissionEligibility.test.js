"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  verifySellerCommissionOrder,
} = require(
  "../src/modules/marketplace/marketplaceCommissionEligibility"
);

function fixture(overrides = {}) {
  const calls = [];

  const order = {
    id: "order-a",
    tenantId: "seller-a",
    status: "COMPLETED",
    paymentMethod: "CASH_ON_DELIVERY",
    saleId: "sale-a",
    completedAt: new Date("2026-10-28T10:00:00Z"),
    currency: "RWF",
    sellerCountryCode: "RW",
    ...overrides,
  };

  const tx = {
    async $queryRaw() {
      calls.push("context");
      return [{ tenant_id: "seller-a" }];
    },
    marketplaceRequest: {
      async findFirst(query) {
        calls.push(["order-read", query]);
        return order;
      },
    },
  };

  return { tx, calls, order };
}

async function check(fixtureOverrides = {}, inputOverrides = {}) {
  const f = fixture(fixtureOverrides);
  const result = await verifySellerCommissionOrder({
    tx: f.tx,
    tenantId: "seller-a",
    requestId: "order-a",
    ...inputOverrides,
  });
  return { ...f, result };
}

test("completed seller order is eligible for review only", async () => {
  const { result } = await check();

  assert.equal(result.orderCompleted, true);
  assert.equal(result.saleId, "sale-a");
  assert.equal(result.collectionMode, "SELLER_COLLECTED");
  assert.equal(result.postingAuthorized, false);
});

test("never assumes approved commission policy", async () => {
  const { result } = await check();

  assert.equal(result.commissionPolicyApproved, false);
  assert.equal(result.sellerCollectionVerified, false);
});

test("requires an existing database transaction", async () => {
  await assert.rejects(
    verifySellerCommissionOrder({
      tenantId: "seller-a",
      requestId: "order-a",
    }),
    /MARKETPLACE_COMMISSION_TRANSACTION_REQUIRED/
  );
});

test("rejects missing tenant identity", async () => {
  const { tx } = fixture();

  await assert.rejects(
    verifySellerCommissionOrder({
      tx,
      tenantId: "",
      requestId: "order-a",
    }),
    /MARKETPLACE_COMMISSION_TENANT_REQUIRED/
  );
});

test("rejects mismatched tenant context before order read", async () => {
  const { tx, calls } = fixture();

  await assert.rejects(
    verifySellerCommissionOrder({
      tx,
      tenantId: "seller-b",
      requestId: "order-a",
    }),
    /MARKETPLACE_COMMISSION_TENANT_CONTEXT_MISMATCH/
  );

  assert.deepEqual(calls, ["context"]);
});

test("queries order using both order and seller identity", async () => {
  const { calls } = await check();

  assert.deepEqual(calls[1][1].where, {
    id: "order-a",
    tenantId: "seller-a",
  });
});

test("rejects incorrect order tenant returned by adapter", async () => {
  await assert.rejects(
    check({ tenantId: "seller-b" }),
    /MARKETPLACE_COMMISSION_ORDER_NOT_FOUND/
  );
});

test("rejects incomplete and cancelled orders", async () => {
  for (const status of [
    "REQUESTED",
    "CONFIRMED",
    "CANCELLED",
    "REJECTED",
  ]) {
    await assert.rejects(
      check({ status }),
      /MARKETPLACE_COMMISSION_ORDER_NOT_COMPLETED/
    );
  }
});

test("requires the linked completed sale", async () => {
  await assert.rejects(
    check({ saleId: null }),
    /MARKETPLACE_COMMISSION_ORDER_NOT_COMPLETED/
  );
});

test("requires valid completion timestamp", async () => {
  await assert.rejects(
    check({ completedAt: null }),
    /MARKETPLACE_COMMISSION_ORDER_NOT_COMPLETED/
  );
});

test("rejects unsupported collection methods", async () => {
  await assert.rejects(
    check({ paymentMethod: "UNKNOWN_METHOD" }),
    /MARKETPLACE_COMMISSION_COLLECTION_MODE_UNSUPPORTED/
  );
});

test("rejects unapproved market currency", async () => {
  await assert.rejects(
    check({
      sellerCountryCode: "KE",
      currency: "KES",
    })
  );
});

test("returns immutable eligibility evidence", async () => {
  const { result } = await check();
  assert.ok(Object.isFrozen(result));
});
