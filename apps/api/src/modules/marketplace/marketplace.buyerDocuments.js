"use strict";

const prisma = require("../../config/database");
const { readBuyerAuthorizedPaymentStatus } = require("./marketplaceBuyerAuthorizedPaymentRead");
const { readBuyerAuthorizedRefundProgress } = require("./marketplaceBuyerAuthorizedRefundRead");
const { readBuyerAuthorizedDisputeProgress } = require("./marketplaceBuyerAuthorizedDisputeRead");
const { getWeb04RestrictedDb } = require("./marketplaceWeb04RestrictedDb");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_AVAILABLE = Object.freeze({
  status: "UNAVAILABLE",
  label: "Refund and dispute tracking unavailable",
  message: "No verified refund or dispute update is available here. Contact the store using your order details for help. Do not assume a refund is approved or completed.",
});

// No direct reads of financial tables; status comes exclusively from WEB-03's
// protected backend reader. A POS receipt number is not payment evidence.
async function readBuyerOrderDocument({ db, customerId, orderId, readPaymentStatus, readRefundProgress = readBuyerAuthorizedRefundProgress, readDisputeProgress = readBuyerAuthorizedDisputeProgress }) {
  if (typeof customerId !== "string" || !customerId.trim() ||
      typeof orderId !== "string" || !UUID.test(orderId)) return null;
  const order = await db.marketplaceRequest.findFirst({
    where: { id: orderId, marketplaceCustomerId: customerId },
    select: {
      id: true, tenantId: true, requestNumber: true, trackingToken: true,
      status: true, fulfilmentMethod: true, submittedAt: true,
      sellerNameSnapshot: true, sellerPhoneSnapshot: true,
      currency: true, subtotal: true, deliveryFee: true, total: true,
      items: { orderBy: { createdAt: "asc" }, select: {
        id: true, productTitleSnapshot: true, quantity: true,
        unitPrice: true, lineTotal: true,
      } },
      sale: { select: { receiptNumber: true } },
    },
  });
  if (!order || !order.tenantId || !order.trackingToken) return null;

  const paymentStatus = await readPaymentStatus(order.trackingToken, { db });
  const refundProgress = await readRefundProgress(order.trackingToken, { db });
  const disputeProgress = await readDisputeProgress(order.trackingToken, { db });
  const safeStatus = paymentStatus &&
    ["PENDING", "SUCCESS", "FAILED", "CANCELLED", "UNAVAILABLE"].includes(paymentStatus.status)
    ? paymentStatus : null;
  const fallback = { status: "UNAVAILABLE", verified: false,
    label: "Payment confirmation unavailable",
    message: "Online payment confirmation is unavailable. Contact the store before paying again." };
  const value = safeStatus && !(safeStatus.status === "SUCCESS" && safeStatus.verified !== true) ? safeStatus : fallback;
  // A received store receipt reference can exist independently of provider verification.
  const receiptNumber = order.status === "COMPLETED" &&
    typeof order.sale?.receiptNumber === "string" && order.sale.receiptNumber.trim()
    ? order.sale.receiptNumber.trim().slice(0, 100) : null;

  return {
    orderNumber: order.requestNumber,
    status: order.status,
    placedAt: order.submittedAt,
    fulfilmentMethod: order.fulfilmentMethod,
    storeName: order.sellerNameSnapshot,
    storePhone: order.sellerPhoneSnapshot || null,
    currency: order.currency,
    subtotal: order.subtotal,
    deliveryFee: order.deliveryFee,
    total: order.total,
    items: order.items.map(item => ({
      id: item.id,
      name: item.productTitleSnapshot,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      lineTotal: item.lineTotal,
    })),
    documentType: receiptNumber ? "STORE_RECEIPT_REFERENCE" : "ORDER_SUMMARY",
    receiptNumber,
    // Contact details are order snapshots, not proof of a dispute case.
    support: {
      disputeCaseAvailable: Boolean(disputeProgress && ["OPEN", "UNDER_REVIEW", "WAITING_FOR_BUYER", "RESOLVED", "CLOSED"].includes(disputeProgress.status)),
      storePhone: typeof order.sellerPhoneSnapshot === "string"
        ? (order.sellerPhoneSnapshot.trim().slice(0, 80) || null) : null,
    },
    paymentStatus: {
      status: value.status,
      verified: value.status === "SUCCESS" && value.verified === true,
      label: value.label || fallback.label,
      message: value.message || fallback.message,
    },
    refundDispute: {
      status: "UNAVAILABLE", // Legacy combined-status field stays fail-closed.
      refund: refundProgress && typeof refundProgress.status === "string" &&
        ["UNAVAILABLE", "NONE_RECORDED", "REQUESTED", "PROCESSING", "SUCCEEDED", "FAILED", "CANCELLED"].includes(refundProgress.status)
        ? refundProgress : {
          status:"UNAVAILABLE", label:"Refund progress unavailable",
          message:"No authorized refund status is available. Contact the store."
        },
      dispute: disputeProgress && typeof disputeProgress.status === "string" &&
        ["UNAVAILABLE", "NONE_RECORDED", "OPEN", "UNDER_REVIEW", "WAITING_FOR_BUYER", "RESOLVED", "CLOSED"].includes(disputeProgress.status)
        ? disputeProgress : NOT_AVAILABLE,
    },
  };
}

async function getBuyerOrderDocument(req, res) {
  res.set("Cache-Control", "private, no-store");
  try {
    const customerId = req.marketplaceCustomer?.id;
    if (!customerId) return res.status(401).json({ message: "Sign in to continue." });
    const document = await readBuyerOrderDocument({
      db: prisma, customerId, orderId: req.params.orderId,
      readPaymentStatus: readBuyerAuthorizedPaymentStatus,
      readDisputeProgress: token => readBuyerAuthorizedDisputeProgress(token, { db: getWeb04RestrictedDb() }),
    });
    if (!document) return res.status(404).json({ message: "Order not found." });
    return res.json({ document });
  } catch {
    return res.status(503).json({ message: "Order details are temporarily unavailable." });
  }
}

module.exports = Object.freeze({ getBuyerOrderDocument, readBuyerOrderDocument });
