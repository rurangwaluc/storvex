"use strict";

const {
  requireMoneyPolicy,
} = require("./marketplaceMoney");

/*
 * Read-only eligibility check for seller-collected orders.
 *
 * Checks authoritative order state within a supplied transaction.
 * Does not calculate or post commission.
 * Does not approve a commercial policy.
 * Does not establish that the seller has received cash.
 */

function requiredId(value, code) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value !== value.trim()
  ) {
    throw new Error(code);
  }
  return value;
}

async function verifySellerCommissionOrder({
  tx,
  tenantId,
  requestId,
} = {}) {
  if (
    !tx ||
    typeof tx.$queryRaw !== "function" ||
    typeof tx.marketplaceRequest?.findFirst !== "function"
  ) {
    throw new Error(
      "MARKETPLACE_COMMISSION_TRANSACTION_REQUIRED"
    );
  }

  const seller = requiredId(
    tenantId,
    "MARKETPLACE_COMMISSION_TENANT_REQUIRED"
  );

  const request = requiredId(
    requestId,
    "MARKETPLACE_COMMISSION_REQUEST_REQUIRED"
  );

  const context = await tx.$queryRaw`
    SELECT NULLIF(
      current_setting('app.tenant_id', true),
      ''
    ) AS tenant_id
  `;

  if (
    !Array.isArray(context) ||
    context.length !== 1 ||
    context[0]?.tenant_id !== seller
  ) {
    throw new Error(
      "MARKETPLACE_COMMISSION_TENANT_CONTEXT_MISMATCH"
    );
  }

  const order = await tx.marketplaceRequest.findFirst({
    where: {
      id: request,
      tenantId: seller,
    },
    select: {
      id: true,
      tenantId: true,
      status: true,
      paymentMethod: true,
      saleId: true,
      completedAt: true,
      currency: true,
      sellerCountryCode: true,
    },
  });

  if (
    !order ||
    order.id !== request ||
    order.tenantId !== seller
  ) {
    throw new Error(
      "MARKETPLACE_COMMISSION_ORDER_NOT_FOUND"
    );
  }

  if (
    order.status !== "COMPLETED" ||
    !order.saleId ||
    !(order.completedAt instanceof Date) ||
    !Number.isFinite(order.completedAt.getTime())
  ) {
    throw new Error(
      "MARKETPLACE_COMMISSION_ORDER_NOT_COMPLETED"
    );
  }

  const eligibleMethods = new Set([
    "CASH_ON_DELIVERY",
    "MOMO_ON_DELIVERY",
    "PAY_ON_PICKUP",
    "SELLER_APPROVED_OTHER",
  ]);

  if (!eligibleMethods.has(order.paymentMethod)) {
    throw new Error(
      "MARKETPLACE_COMMISSION_COLLECTION_MODE_UNSUPPORTED"
    );
  }

  const market = requireMoneyPolicy(
    order.sellerCountryCode,
    order.currency
  );

  return Object.freeze({
    tenantId: seller,
    requestId: request,
    saleId: order.saleId,
    countryCode: market.countryCode,
    currency: market.currency,
    collectionMode: "SELLER_COLLECTED",
    orderCompleted: true,
    commissionPolicyApproved: false,
    sellerCollectionVerified: false,
    postingAuthorized: false,
  });
}

module.exports = {
  verifySellerCommissionOrder,
};
