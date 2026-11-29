"use strict";
const { exactAmount, addExactAmounts } = require("./marketplaceMoney");
const { verifyMarketplaceRecordedPayment } = require("./marketplacePaymentEvidence");

function fail(code) { const e = new Error(code); e.code = code; return e; }
function amount(value) {
  try { return exactAmount(value); }
  catch { throw fail("MARKETPLACE_ORDER_AMOUNT_NOT_EXACT"); }
}

/*
 * Read-only reconciliation of Marketplace order snapshots against recorded
 * seller POS payment evidence, within a supplied tenant-scoped transaction.
 * This validates arithmetic, NOT commissionability or policy approval.
 * No database writes, ledger posting, seller debt or settlement assertions.
 */
async function verifyMarketplaceOrderAmounts({ tx, tenantId, requestId } = {}) {
  // Existing verifier enforces transaction tenant context, completed order,
  // finalized paid sale, no refunds and matching recorded sale payments.
  const payment = await verifyMarketplaceRecordedPayment({ tx, tenantId, requestId });
  if (typeof tx.marketplaceRequestItem?.findMany !== "function" ||
      typeof tx.marketplaceRequest?.findFirst !== "function") {
    throw fail("MARKETPLACE_ORDER_AMOUNT_TRANSACTION_REQUIRED");
  }
  const order = await tx.marketplaceRequest.findFirst({
    where: { id: payment.requestId, tenantId: payment.tenantId },
    select: { id: true, tenantId: true, saleId: true, currency: true,
      sellerCountryCode: true, subtotal: true, deliveryFee: true, total: true },
  });
  if (!order || order.id !== payment.requestId || order.tenantId !== payment.tenantId ||
      order.saleId !== payment.saleId || order.currency !== payment.currency ||
      order.sellerCountryCode !== payment.countryCode) {
    throw fail("MARKETPLACE_ORDER_AMOUNT_IDENTITY_MISMATCH");
  }
  const items = await tx.marketplaceRequestItem.findMany({
    where: { requestId: payment.requestId },
    select: { id: true, requestId: true, productId: true,
      quantity: true, unitPrice: true, lineTotal: true },
  });
  if (!Array.isArray(items) || items.length === 0) {
    throw fail("MARKETPLACE_ORDER_AMOUNT_ITEMS_MISSING");
  }
  const seen = new Set();
  const lines = items.map(item => {
    if (!item || typeof item.id !== "string" || !item.id || seen.has(item.id) ||
        item.requestId !== payment.requestId ||
        typeof item.productId !== "string" || !item.productId ||
        !Number.isSafeInteger(item.quantity) || item.quantity <= 0) {
      throw fail("MARKETPLACE_ORDER_AMOUNT_ITEM_INVALID");
    }
    seen.add(item.id);
    const unit = amount(item.unitPrice);
    const line = amount(item.lineTotal);
    if (unit * BigInt(item.quantity) !== line) {
      throw fail("MARKETPLACE_ORDER_AMOUNT_LINE_MISMATCH");
    }
    return line;
  });
  const subtotal = amount(order.subtotal);
  const delivery = amount(order.deliveryFee);
  const total = amount(order.total);
  if (addExactAmounts(lines) !== subtotal || subtotal + delivery !== total ||
      total !== amount(payment.recordedGrossAmount)) {
    throw fail("MARKETPLACE_ORDER_AMOUNT_TOTAL_MISMATCH");
  }
  return Object.freeze({
    tenantId: payment.tenantId,
    requestId: payment.requestId,
    saleId: payment.saleId,
    countryCode: payment.countryCode,
    currency: payment.currency,
    collectionMode: "SELLER_COLLECTED",
    productSubtotal: subtotal.toString(),
    deliveryFee: delivery.toString(),
    recordedGrossAmount: total.toString(),
    itemCount: items.length,
    orderAmountsReconciled: true,
    sellerPaymentRecorded: true,
    externalSettlementVerified: false,
    commissionBaseVerified: false,
    commissionPolicyApproved: false,
    commissionRecognized: false,
    receivableRecorded: false,
    postingAuthorized: false,
  });
}
module.exports = { verifyMarketplaceOrderAmounts };
