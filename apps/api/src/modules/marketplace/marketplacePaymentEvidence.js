"use strict";

const {
  exactAmount,
  addExactAmounts,
} = require("./marketplaceMoney");

const {
  verifySellerCommissionOrder,
} = require("./marketplaceCommissionEligibility");

/*
 * Validates the payment recorded by the seller's POS.
 *
 * A SalePayment is a seller-entered business record, NOT
 * independent confirmation of bank or MoMo settlement.
 *
 * Does not recognize commission, establish debt, authorize
 * a payout, post a journal, or write to the database.
 */

function failure(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

function rwf(value, allowZero = true) {
  try {
    return exactAmount(value, { allowZero });
  } catch {
    throw failure(
      "MARKETPLACE_PAYMENT_EVIDENCE_AMOUNT_NOT_EXACT"
    );
  }
}

async function verifyMarketplaceRecordedPayment({
  tx,
  tenantId,
  requestId,
} = {}) {
  if (
    !tx ||
    typeof tx.sale?.findFirst !== "function" ||
    typeof tx.salePayment?.findMany !== "function" ||
    typeof tx.saleRefund?.findFirst !== "function"
  ) {
    throw failure(
      "MARKETPLACE_PAYMENT_EVIDENCE_TRANSACTION_REQUIRED"
    );
  }

  const order = await verifySellerCommissionOrder({
    tx,
    tenantId,
    requestId,
  });

  const sale = await tx.sale.findFirst({
    where: {
      id: order.saleId,
      tenantId: order.tenantId,
    },
    select: {
      id: true,
      tenantId: true,
      isDraft: true,
      isCancelled: true,
      draftSource: true,
      finalizedAt: true,
      status: true,
      total: true,
      amountPaid: true,
      balanceDue: true,
      refundedTotal: true,
    },
  });

  if (
    !sale ||
    sale.id !== order.saleId ||
    sale.tenantId !== order.tenantId ||
    sale.isDraft !== false ||
    sale.isCancelled !== false ||
    sale.draftSource !== "MARKETPLACE" ||
    !(sale.finalizedAt instanceof Date) ||
    !Number.isFinite(sale.finalizedAt.getTime()) ||
    sale.status !== "PAID"
  ) {
    throw failure(
      "MARKETPLACE_PAYMENT_EVIDENCE_SALE_INVALID"
    );
  }

  const total = rwf(sale.total, false);
  const amountPaid = rwf(sale.amountPaid);
  const balanceDue = rwf(sale.balanceDue);
  const refundedTotal = rwf(sale.refundedTotal);

  if (
    total !== amountPaid ||
    balanceDue !== 0n ||
    refundedTotal !== 0n
  ) {
    throw failure(
      "MARKETPLACE_PAYMENT_EVIDENCE_BALANCE_INVALID"
    );
  }

  // Any linked refund means review is required.
  // No assumption about refund status or restoration.
  const refund = await tx.saleRefund.findFirst({
    where: {
      saleId: sale.id,
      tenantId: order.tenantId,
    },
    select: { id: true },
  });

  if (refund) {
    throw failure(
      "MARKETPLACE_PAYMENT_EVIDENCE_REFUND_REVIEW_REQUIRED"
    );
  }

  const payments = await tx.salePayment.findMany({
    where: {
      saleId: sale.id,
      tenantId: order.tenantId,
    },
    select: {
      id: true,
      saleId: true,
      tenantId: true,
      amount: true,
      method: true,
    },
  });

  if (!Array.isArray(payments) || payments.length === 0) {
    throw failure(
      "MARKETPLACE_PAYMENT_EVIDENCE_PAYMENTS_MISSING"
    );
  }

  const amounts = payments.map((payment) => {
    if (
      !payment ||
      typeof payment.id !== "string" ||
      !payment.id ||
      payment.saleId !== sale.id ||
      payment.tenantId !== order.tenantId ||
      typeof payment.method !== "string" ||
      !payment.method
    ) {
      throw failure(
        "MARKETPLACE_PAYMENT_EVIDENCE_PAYMENT_INVALID"
      );
    }

    return rwf(payment.amount, false);
  });

  if (addExactAmounts(amounts) !== total) {
    throw failure(
      "MARKETPLACE_PAYMENT_EVIDENCE_PAYMENTS_MISMATCH"
    );
  }

  return Object.freeze({
    tenantId: order.tenantId,
    requestId: order.requestId,
    saleId: sale.id,
    countryCode: order.countryCode,
    currency: order.currency,
    collectionMode: "SELLER_COLLECTED",
    recordedGrossAmount: total.toString(),
    recordedPaymentCount: payments.length,
    sellerPaymentRecorded: true,
    externalSettlementVerified: false,
    commissionPolicyApproved: false,
    postingAuthorized: false,
  });
}

module.exports = {
  verifyMarketplaceRecordedPayment,
};
