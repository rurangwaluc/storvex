"use strict";

const {
  allocateMarketplacePayment,
  COLLECTION_MODES,
} = require("./marketplaceAllocation");

const {
  buildMarketplaceJournal,
  SIDES,
} = require("./marketplaceJournal");

const ACCOUNTS = Object.freeze({
  PROCESSOR_RECEIVABLE: "PROCESSOR_RECEIVABLE",
  SELLER_PAYABLE_PENDING: "SELLER_PAYABLE_PENDING",
  PLATFORM_COMMISSION_PENDING: "PLATFORM_COMMISSION_PENDING",
  PROVIDER_FEE_CLEARING: "PROVIDER_FEE_CLEARING",
});

function deny(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

/*
 * Accounting preview only.
 *
 * These are provisional allocation accounts, NOT recognized
 * revenue, an actual seller balance, or evidence of payment.
 *
 * No database write, provider call or live posting.
 */
function buildPlatformCollectedAccountingPreview({
  countryCode,
  currency,
  collectionMode,
  grossAmount,
  commissionableAmount,
  rateBps,
  policyReference,
  providerFee,
  eventReference,
} = {}) {
  if (collectionMode !== COLLECTION_MODES.PLATFORM) {
    deny("MARKETPLACE_LEDGER_PLATFORM_COLLECTION_REQUIRED");
  }

  const allocation = allocateMarketplacePayment({
    countryCode,
    currency,
    collectionMode,
    grossAmount,
    commissionableAmount,
    rateBps,
    policyReference,
    providerFee,
  });

  const lines = [
    {
      accountCode: ACCOUNTS.PROCESSOR_RECEIVABLE,
      side: SIDES.DEBIT,
      amount: allocation.grossAmount,
    },
  ];

  const credits = [
    [ACCOUNTS.SELLER_PAYABLE_PENDING, allocation.sellerProceeds],
    [ACCOUNTS.PLATFORM_COMMISSION_PENDING, allocation.commissionAmount],
    [ACCOUNTS.PROVIDER_FEE_CLEARING, allocation.providerFee],
  ];

  for (const [accountCode, amount] of credits) {
    if (BigInt(amount) > 0n) {
      lines.push({
        accountCode,
        side: SIDES.CREDIT,
        amount,
      });
    }
  }

  // A valid journal needs both sides.
  const journal = buildMarketplaceJournal({
    countryCode: allocation.countryCode,
    currency: allocation.currency,
    eventReference,
    eventType: "PLATFORM_PAYMENT_ALLOCATION_PREVIEW",
    entries: lines,
  });

  return Object.freeze({
    allocation,
    journal,
    previewOnly: true,
    providerPaymentVerified: false,
    recognizedRevenue: false,
    financialPostingAuthorized: false,
  });
}

/*
 * Reverse every debit and credit exactly.
 *
 * The caller must later supply independently verified,
 * immutable original posting evidence before any live use.
 */

/*
 * Seller-collected payment preview.
 *
 * The seller holds the customer funds, not Storvex.
 * This is an unposted commission receivable proposal.
 * It must never be treated as collected commission revenue.
 */
function buildSellerCollectedAccountingPreview({
  countryCode,
  currency,
  collectionMode,
  grossAmount,
  commissionableAmount,
  rateBps,
  policyReference,
  providerFee,
  eventReference,
} = {}) {
  if (collectionMode !== COLLECTION_MODES.SELLER) {
    deny("MARKETPLACE_LEDGER_SELLER_COLLECTION_REQUIRED");
  }

  const allocation = allocateMarketplacePayment({
    countryCode,
    currency,
    collectionMode,
    grossAmount,
    commissionableAmount,
    rateBps,
    policyReference,
    providerFee,
  });

  // Zero commission produces no accounting entry.
  // Do not invent a receivable when nothing is owed.
  if (BigInt(allocation.commissionAmount) === 0n) {
    return Object.freeze({
      allocation,
      journal: null,
      previewOnly: true,
      providerPaymentVerified: false,
      commissionReceivableAuthorized: false,
      recognizedRevenue: false,
      financialPostingAuthorized: false,
    });
  }

  const journal = buildMarketplaceJournal({
    countryCode: allocation.countryCode,
    currency: allocation.currency,
    eventReference,
    eventType: "SELLER_COMMISSION_RECEIVABLE_PREVIEW",
    entries: [
      {
        accountCode: "SELLER_COMMISSION_RECEIVABLE_PENDING",
        side: SIDES.DEBIT,
        amount: allocation.commissionAmount,
      },
      {
        accountCode: ACCOUNTS.PLATFORM_COMMISSION_PENDING,
        side: SIDES.CREDIT,
        amount: allocation.commissionAmount,
      },
    ],
  });

  return Object.freeze({
    allocation,
    journal,
    previewOnly: true,
    providerPaymentVerified: false,
    commissionReceivableAuthorized: false,
    recognizedRevenue: false,
    financialPostingAuthorized: false,
  });
}


/*
 * Seller-collected payment preview.
 *
 * The seller holds the customer funds, not Storvex.
 * This is an unposted commission receivable proposal.
 * It must never be treated as collected commission revenue.
 */
function buildSellerCollectedAccountingPreview({
  countryCode,
  currency,
  collectionMode,
  grossAmount,
  commissionableAmount,
  rateBps,
  policyReference,
  providerFee,
  eventReference,
} = {}) {
  if (collectionMode !== COLLECTION_MODES.SELLER) {
    deny("MARKETPLACE_LEDGER_SELLER_COLLECTION_REQUIRED");
  }

  const allocation = allocateMarketplacePayment({
    countryCode,
    currency,
    collectionMode,
    grossAmount,
    commissionableAmount,
    rateBps,
    policyReference,
    providerFee,
  });

  // Zero commission produces no accounting entry.
  // Do not invent a receivable when nothing is owed.
  if (BigInt(allocation.commissionAmount) === 0n) {
    return Object.freeze({
      allocation,
      journal: null,
      previewOnly: true,
      providerPaymentVerified: false,
      commissionReceivableAuthorized: false,
      recognizedRevenue: false,
      financialPostingAuthorized: false,
    });
  }

  const journal = buildMarketplaceJournal({
    countryCode: allocation.countryCode,
    currency: allocation.currency,
    eventReference,
    eventType: "SELLER_COMMISSION_RECEIVABLE_PREVIEW",
    entries: [
      {
        accountCode: "SELLER_COMMISSION_RECEIVABLE_PENDING",
        side: SIDES.DEBIT,
        amount: allocation.commissionAmount,
      },
      {
        accountCode: ACCOUNTS.PLATFORM_COMMISSION_PENDING,
        side: SIDES.CREDIT,
        amount: allocation.commissionAmount,
      },
    ],
  });

  return Object.freeze({
    allocation,
    journal,
    previewOnly: true,
    providerPaymentVerified: false,
    commissionReceivableAuthorized: false,
    recognizedRevenue: false,
    financialPostingAuthorized: false,
  });
}

function buildMarketplaceReversalPreview({
  originalJournal,
  eventReference,
} = {}) {
  if (
    !originalJournal ||
    typeof originalJournal !== "object" ||
    !Array.isArray(originalJournal.entries) ||
    originalJournal.entries.length < 2
  ) {
    deny("MARKETPLACE_LEDGER_ORIGINAL_REQUIRED");
  }

  // Revalidate the original; do not trust arbitrary totals
  // supplied by the caller.
  const validated = buildMarketplaceJournal({
    countryCode: originalJournal.countryCode,
    currency: originalJournal.currency,
    eventReference: originalJournal.eventReference,
    eventType: originalJournal.eventType,
    entries: originalJournal.entries,
  });

  if (
    validated.totalDebits !== originalJournal.totalDebits ||
    validated.totalCredits !== originalJournal.totalCredits
  ) {
    deny("MARKETPLACE_LEDGER_ORIGINAL_MISMATCH");
  }

  const oppositeEntries = validated.entries.map(entry => ({
    accountCode: entry.accountCode,
    side: entry.side === SIDES.DEBIT
      ? SIDES.CREDIT
      : SIDES.DEBIT,
    amount: entry.amount,
  }));

  const journal = buildMarketplaceJournal({
    countryCode: validated.countryCode,
    currency: validated.currency,
    eventReference,
    eventType: "FULL_REVERSAL_PREVIEW",
    entries: oppositeEntries,
  });

  return Object.freeze({
    originalReference: validated.eventReference,
    journal,
    previewOnly: true,
    reversalExecuted: false,
    financialPostingAuthorized: false,
  });
}

module.exports = Object.freeze({
  ACCOUNTS,
  buildPlatformCollectedAccountingPreview,
  buildSellerCollectedAccountingPreview,
  buildSellerCollectedAccountingPreview,
  buildMarketplaceReversalPreview,
});
