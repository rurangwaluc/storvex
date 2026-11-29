"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { verifyMarketplaceOrderAmounts } = require("../src/modules/marketplace/marketplaceOrderAmountEvidence");
function fixture({ order = {}, items, sale = {}, contextTenant = "seller-a", payments, refund = null } = {}) {
  const calls = [];
  const orderData = {
    id: "order-a", tenantId: "seller-a", saleId: "sale-a", status: "COMPLETED",
    paymentMethod: "CASH_ON_DELIVERY", completedAt: new Date("2026-10-28T10:00:00Z"),
    sellerCountryCode: "RW", currency: "RWF", subtotal: 9000, deliveryFee: 1000,
    total: 10000, ...order,
  };
  const tx = {
    async $queryRaw() { calls.push("context"); return [{ tenant_id: contextTenant }]; },
    marketplaceRequest: { async findFirst(query) { calls.push(["order", query]); return orderData; } },
    marketplaceRequestItem: { async findMany(query) { calls.push(["items", query]); return items === undefined ? [
      { id: "i1", requestId: "order-a", productId: "p1", quantity: 2, unitPrice: 4500, lineTotal: 9000 },
    ] : items; } },
    sale: { async findFirst(query) { calls.push(["sale", query]); return {
      id: "sale-a", tenantId: "seller-a", isDraft: false, isCancelled: false,
      draftSource: "MARKETPLACE", finalizedAt: new Date("2026-10-28T10:00:00Z"),
      status: "PAID", total: 10000, amountPaid: 10000, balanceDue: 0, refundedTotal: 0,
      ...sale,
    }; } },
    saleRefund: { async findFirst(query) { calls.push(["refund", query]); return refund; } },
    salePayment: { async findMany(query) { calls.push(["payments", query]); return payments === undefined ? [
      { id: "pay1", saleId: "sale-a", tenantId: "seller-a", amount: 10000, method: "CASH" },
    ] : payments; } },
  };
  return { tx, calls };
}
const check = (opts = {}, inputs = {}) => {
  const f = fixture(opts);
  return verifyMarketplaceOrderAmounts({ tx: f.tx, tenantId: "seller-a", requestId: "order-a", ...inputs });
};
test("reconciles item snapshot subtotal and delivery to paid gross", async () => {
  const v = await check();
  assert.equal(v.productSubtotal, "9000"); assert.equal(v.deliveryFee, "1000");
  assert.equal(v.recordedGrossAmount, "10000"); assert.equal(v.itemCount, 1);
  assert.equal(v.orderAmountsReconciled, true); assert.ok(Object.isFrozen(v));
});
test("does not assert approved base, policy, external settlement or posting", async () => {
  const v = await check();
  for (const key of ["commissionBaseVerified", "commissionPolicyApproved", "externalSettlementVerified", "commissionRecognized", "receivableRecorded", "postingAuthorized"]) assert.equal(v[key], false);
  assert.equal(v.collectionMode, "SELLER_COLLECTED");
});
test("rejects missing items", async () => { await assert.rejects(check({ items: [] }), /ITEMS_MISSING/); });
test("rejects mismatched line arithmetic", async () => { await assert.rejects(check({ items: [{ id: "i1", requestId: "order-a", productId: "p1", quantity: 2, unitPrice: 4000, lineTotal: 9000 }] }), /LINE_MISMATCH/); });
test("rejects wrong order item identity", async () => { await assert.rejects(check({ items: [{ id: "i1", requestId: "other", productId: "p1", quantity: 2, unitPrice: 4500, lineTotal: 9000 }] }), /ITEM_INVALID/); });
test("rejects repeated item identity", async () => { const i = { id: "i1", requestId: "order-a", productId: "p1", quantity: 1, unitPrice: 4500, lineTotal: 4500 }; await assert.rejects(check({ items: [i, i] }), /ITEM_INVALID/); });
test("rejects fractional and unsafe item amounts", async () => { for (const n of [4500.5, Number.MAX_SAFE_INTEGER + 1, NaN]) await assert.rejects(check({ items: [{ id: "i1", requestId: "order-a", productId: "p1", quantity: 2, unitPrice: n, lineTotal: 9000 }] }), /NOT_EXACT/); });
test("rejects fractional or unsafe quantities", async () => { for (const n of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) await assert.rejects(check({ items: [{ id: "i1", requestId: "order-a", productId: "p1", quantity: n, unitPrice: 4500, lineTotal: 9000 }] }), /ITEM_INVALID/); });
test("rejects wrong subtotal", async () => { await assert.rejects(check({ order: { subtotal: 8999 } }), /TOTAL_MISMATCH/); });
test("rejects wrong delivery or total", async () => { await assert.rejects(check({ order: { deliveryFee: 999 } }), /TOTAL_MISMATCH/); await assert.rejects(check({ order: { total: 9000 } }), /TOTAL_MISMATCH/); });
test("rejects order and sale mismatch", async () => { await assert.rejects(check({ order: { saleId: "other" } }), /EVIDENCE_SALE_INVALID|IDENTITY_MISMATCH/); });
test("rejects tenant mismatch before order financial reads", async () => { const f = fixture({ contextTenant: "other" }); await assert.rejects(verifyMarketplaceOrderAmounts({ tx: f.tx, tenantId: "seller-a", requestId: "order-a" }), /TENANT_CONTEXT_MISMATCH/); assert.deepEqual(f.calls, ["context"]); });
test("rejects unrecorded payment or refunds", async () => { await assert.rejects(check({ sale: { amountPaid: 0 } }), /BALANCE_INVALID/); await assert.rejects(check({ refund: { id: "r1" } }), /REFUND_REVIEW_REQUIRED/); });
test("scopes both order and item lookups", async () => { const f = fixture(); await verifyMarketplaceOrderAmounts({ tx: f.tx, tenantId: "seller-a", requestId: "order-a" }); assert.deepEqual(f.calls.find(c => Array.isArray(c) && c[0] === "items")[1].where, { requestId: "order-a" }); assert.deepEqual(f.calls.filter(c => Array.isArray(c) && c[0] === "order").at(-1)[1].where, { id: "order-a", tenantId: "seller-a" }); });
