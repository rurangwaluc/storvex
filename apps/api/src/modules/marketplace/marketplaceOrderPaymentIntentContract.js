"use strict";

// BE-05 backend contract. Never creates a payment or accesses a provider.
// Trust only persisted order/item snapshots inside an authorized transaction.

function deny(code) { const error = new Error(code); error.code = code; throw error; }
function id(v) { return typeof v === "string" && v.length > 0 && v.length <= 160 && v.trim() === v; }
function exact(v, allowZero = false) {
  if (typeof v === "bigint") { if (v >= (allowZero ? 0n : 1n)) return v; }
  else if (typeof v === "number" && Number.isSafeInteger(v) && v >= (allowZero ? 0 : 1)) return BigInt(v);
  deny("BE05_UNSAFE_AMOUNT");
}
function keysExact(obj, allowed) {
  return obj && typeof obj === "object" && !Array.isArray(obj) &&
    Object.keys(obj).every(k => allowed.includes(k));
}
function requestContract(body) {
  if (!keysExact(body, ["tenantId", "requestId", "idempotencyKey"]) ||
      !id(body.tenantId) || !id(body.requestId) || !id(body.idempotencyKey)) {
    deny("BE05_REQUEST_INVALID");
  }
  return Object.freeze({ tenantId: body.tenantId, requestId: body.requestId, idempotencyKey: body.idempotencyKey });
}

async function prepareMarketplacePaymentIntent({ tx, owner, body } = {}) {
  const req = requestContract(body);
  // Upstream authentication alone does not grant permission to cross a tenant boundary.
  if (!owner || owner.tenantId !== req.tenantId || owner.transactionInspectionPassed !== true ||
      owner.financialOperationsEnabled !== false || !id(owner.accountId)) {
    deny("BE05_OWNER_AUTHORIZATION_DENIED");
  }
  if (!tx || typeof tx.marketplaceRequest?.findFirst !== "function" ||
      typeof tx.marketplaceRequestItem?.findMany !== "function") {
    deny("BE05_TRANSACTION_REQUIRED");
  }
  const order = await tx.marketplaceRequest.findFirst({
    where: { id: req.requestId, tenantId: req.tenantId },
    select: { id:true, tenantId:true, status:true, sellerCountryCode:true, currency:true,
      subtotal:true, deliveryFee:true, total:true, fulfilmentMethod:true, paymentMethod:true }
  });
  if (!order || order.id !== req.requestId || order.tenantId !== req.tenantId ||
      order.sellerCountryCode !== "RW" || order.currency !== "RWF" ||
      !["CONFIRMED"].includes(order.status) ||
      !["PICKUP", "DELIVERY"].includes(order.fulfilmentMethod)) {
    deny("BE05_ORDER_NOT_ELIGIBLE");
  }
  // Existing request payment methods are seller-collected. Do not silently
  // reclassify them as a platform-collected online checkout.
  if (!["CASH_ON_DELIVERY", "MOMO_ON_DELIVERY", "PAY_ON_PICKUP", "SELLER_APPROVED_OTHER"].includes(order.paymentMethod)) {
    deny("BE05_PAYMENT_METHOD_UNSUPPORTED");
  }
  const rows = await tx.marketplaceRequestItem.findMany({
    where: { requestId: req.requestId },
    select: { id:true, requestId:true, productId:true, quantity:true, unitPrice:true, lineTotal:true }
  });
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > 25) deny("BE05_ITEMS_INVALID");
  let subtotal = 0n;
  const seen = new Set();
  for (const item of rows) {
    if (!id(item.id) || seen.has(item.id) || !id(item.productId) || item.requestId !== req.requestId ||
        !Number.isSafeInteger(item.quantity) || item.quantity <= 0) deny("BE05_ITEM_INVALID");
    seen.add(item.id);
    const unit = exact(item.unitPrice); const line = exact(item.lineTotal);
    if (unit * BigInt(item.quantity) !== line) deny("BE05_PRICE_CHANGED");
    subtotal += line;
  }
  const storedSubtotal = exact(order.subtotal);
  const delivery = exact(order.deliveryFee, true);
  const total = exact(order.total);
  if (storedSubtotal !== subtotal || subtotal + delivery !== total ||
      (order.fulfilmentMethod === "PICKUP" && delivery !== 0n)) {
    deny("BE05_TOTAL_MISMATCH");
  }
  const requested = Object.freeze({
    tenantId: req.tenantId, requestId:req.requestId, idempotencyKey:req.idempotencyKey,
    countryCode:"RW", currency:"RWF", amount:total,
  });
  // Existing pure helper enforces tenant+key conflict rules; persistence is
  // intentionally unavailable until payment release authorization.
  return Object.freeze({
    ...requested, amount:total.toString(), itemCount:rows.length,
    paymentIntentCreationAuthorized:false, paymentVerified:false,
    providerCheckoutAuthorized:false, ledgerPostingAuthorized:false,
    financialOperationsEnabled:false,
  });
}

module.exports = Object.freeze({ requestContract, prepareMarketplacePaymentIntent });
