"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  verifyMarketplaceRecordedPayment,
} = require(
  "../src/modules/marketplace/marketplacePaymentEvidence"
);

function fixture({
  order = {},
  sale = {},
  payments,
  refund = null,
  contextTenant = "seller-a",
} = {}) {
  const calls = [];

  const tx = {
    async $queryRaw() {
      calls.push("context");
      return [{ tenant_id: contextTenant }];
    },

    marketplaceRequest: {
      async findFirst(query) {
        calls.push(["order", query]);
        return {
          id: "order-a",
          tenantId: "seller-a",
          status: "COMPLETED",
          paymentMethod: "CASH_ON_DELIVERY",
          saleId: "sale-a",
          completedAt: new Date("2026-10-28T10:00:00Z"),
          currency: "RWF",
          sellerCountryCode: "RW",
          ...order,
        };
      },
    },

    sale: {
      async findFirst(query) {
        calls.push(["sale", query]);
        return {
          id: "sale-a",
          tenantId: "seller-a",
          isDraft: false,
          isCancelled: false,
          draftSource: "MARKETPLACE",
          finalizedAt: new Date("2026-10-28T10:00:00Z"),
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
        calls.push(["refund", query]);
        return refund;
      },
    },

    salePayment: {
      async findMany(query) {
        calls.push(["payments", query]);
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
  };

  return { tx, calls };
}

async function verify(options = {}, input = {}) {
  const f = fixture(options);
  return {
    ...f,
    result: await verifyMarketplaceRecordedPayment({
      tx: f.tx,
      tenantId: "seller-a",
      requestId: "order-a",
      ...input,
    }),
  };
}

test("valid recorded payment is review-only evidence", async () => {
  const { result } = await verify();

  assert.equal(result.recordedGrossAmount, "10000");
  assert.equal(result.recordedPaymentCount, 1);
  assert.equal(result.sellerPaymentRecorded, true);
  assert.equal(result.externalSettlementVerified, false);
  assert.equal(result.postingAuthorized, false);
});

test("reads sale, refund and payments within seller scope", async () => {
  const { calls } = await verify();

  assert.deepEqual(calls[2][1].where, {
    id: "sale-a",
    tenantId: "seller-a",
  });

  assert.deepEqual(calls[3][1].where, {
    saleId: "sale-a",
    tenantId: "seller-a",
  });

  assert.deepEqual(calls[4][1].where, {
    saleId: "sale-a",
    tenantId: "seller-a",
  });
});

test("rejects missing transaction capabilities", async () => {
  await assert.rejects(
    verifyMarketplaceRecordedPayment({
      tenantId: "seller-a",
      requestId: "order-a",
    }),
    /MARKETPLACE_PAYMENT_EVIDENCE_TRANSACTION_REQUIRED/
  );
});

test("rejects cross-seller context before financial reads", async () => {
  const f = fixture({ contextTenant: "seller-b" });

  await assert.rejects(
    verifyMarketplaceRecordedPayment({
      tx: f.tx,
      tenantId: "seller-a",
      requestId: "order-a",
    }),
    /MARKETPLACE_COMMISSION_TENANT_CONTEXT_MISMATCH/
  );

  assert.deepEqual(f.calls, ["context"]);
});

test("rejects an invalid linked sale", async () => {
  for (const changes of [
    { tenantId: "seller-b" },
    { isCancelled: true },
    { isDraft: true },
    { draftSource: "POS" },
    { finalizedAt: null },
    { status: "UNPAID" },
  ]) {
    await assert.rejects(
      verify({ sale: changes }),
      /MARKETPLACE_PAYMENT_EVIDENCE_SALE_INVALID/
    );
  }
});

test("rejects unpaid and inconsistent sale balances", async () => {
  for (const changes of [
    { amountPaid: 9000 },
    { balanceDue: 1000 },
    { refundedTotal: 500 },
  ]) {
    await assert.rejects(
      verify({ sale: changes }),
      /MARKETPLACE_PAYMENT_EVIDENCE_BALANCE_INVALID/
    );
  }
});

test("rejects any linked refund record", async () => {
  await assert.rejects(
    verify({ refund: { id: "refund-a" } }),
    /MARKETPLACE_PAYMENT_EVIDENCE_REFUND_REVIEW_REQUIRED/
  );
});

test("rejects missing payment records", async () => {
  await assert.rejects(
    verify({ payments: [] }),
    /MARKETPLACE_PAYMENT_EVIDENCE_PAYMENTS_MISSING/
  );
});

test("rejects inconsistent payment ownership", async () => {
  await assert.rejects(
    verify({
      payments: [{
        id: "payment-a",
        saleId: "sale-a",
        tenantId: "seller-b",
        amount: 10000,
        method: "CASH",
      }],
    }),
    /MARKETPLACE_PAYMENT_EVIDENCE_PAYMENT_INVALID/
  );
});

test("rejects payment sums that differ from sale total", async () => {
  await assert.rejects(
    verify({
      payments: [{
        id: "payment-a",
        saleId: "sale-a",
        tenantId: "seller-a",
        amount: 9000,
        method: "CASH",
      }],
    }),
    /MARKETPLACE_PAYMENT_EVIDENCE_PAYMENTS_MISMATCH/
  );
});

test("accepts multiple recorded payments summing exactly", async () => {
  const { result } = await verify({
    payments: [
      {
        id: "payment-a",
        saleId: "sale-a",
        tenantId: "seller-a",
        amount: 6000,
        method: "CASH",
      },
      {
        id: "payment-b",
        saleId: "sale-a",
        tenantId: "seller-a",
        amount: 4000,
        method: "MOMO",
      },
    ],
  });

  assert.equal(result.recordedGrossAmount, "10000");
  assert.equal(result.recordedPaymentCount, 2);
});

test("rejects fractional and unsafe RWF Float values", async () => {
  for (const amount of [
    10000.5,
    Number.MAX_SAFE_INTEGER + 1,
    NaN,
    Infinity,
  ]) {
    await assert.rejects(
      verify({
        sale: {
          total: amount,
          amountPaid: amount,
        },
      }),
      /MARKETPLACE_PAYMENT_EVIDENCE_AMOUNT_NOT_EXACT/
    );
  }
});

test("returns immutable payment evidence", async () => {
  const { result } = await verify();
  assert.ok(Object.isFrozen(result));
});
