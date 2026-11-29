"use strict";

const {
  inspectMarketplaceFinancialTransaction,
} = require("./marketplaceFinancialTransactionAuthorization");

function deny() {
  const error = new Error(
    "MARKETPLACE_PAYMENT_INTENT_AUTHORIZATION_DENIED"
  );

  error.code =
    "MARKETPLACE_PAYMENT_INTENT_AUTHORIZATION_DENIED";

  throw error;
}

/*
 * Payment-intent authorization inspection.
 *
 * Reuses existing tenant Owner transaction validation.
 *
 * This is not a financial write permission.
 * No database creation, checkout, provider verification,
 * ledger posting, commission or settlement is enabled.
 */
async function inspectMarketplacePaymentIntentAuthorization({
  tx,
  owner,
  sessionToken,
  tenantId,
} = {}) {
  if (
    typeof tenantId !== "string" ||
    !tenantId ||
    !owner ||
    owner.tenantId !== tenantId
  ) {
    deny();
  }

  let inspection;

  try {
    inspection = await inspectMarketplaceFinancialTransaction({
      tx,
      owner,
      sessionToken,
    });
  } catch {
    deny();
  }

  if (
    !inspection ||
    inspection.transactionInspectionPassed !== true ||
    inspection.tenantId !== tenantId ||
    inspection.reviewOnly !== true ||
    inspection.financialOperationsEnabled !== false
  ) {
    deny();
  }

  return Object.freeze({
    tenantId,
    accountId: inspection.accountId,
    membershipId: inspection.membershipId,
    transactionInspectionPassed: true,
    paymentIntentCreationAuthorized: false,
    financialOperationsEnabled: false,
  });
}

module.exports = Object.freeze({
  inspectMarketplacePaymentIntentAuthorization,
});
