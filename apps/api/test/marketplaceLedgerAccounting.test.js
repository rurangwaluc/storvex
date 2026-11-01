"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  buildPlatformCollectedAccountingPreview,
  buildMarketplaceReversalPreview,
} = require(
  "../src/modules/marketplace/marketplaceLedgerAccounting"
);

const input = Object.freeze({
  countryCode: "RW",
  currency: "RWF",
  collectionMode: "PLATFORM_COLLECTED",
  grossAmount: 100000n,
  commissionableAmount: 100000n,
  rateBps: 500,
  policyReference: "policy-test-1",
  providerFee: 2000n,
  eventReference: "payment-test-1",
});

test("platform-collected payment balances exactly", () => {
  const result = buildPlatformCollectedAccountingPreview(input);

  assert.equal(result.journal.totalDebits, "100000");
  assert.equal(result.journal.totalCredits, "100000");
  assert.equal(result.allocation.sellerProceeds, "93000");
  assert.equal(result.allocation.commissionAmount, "5000");
  assert.equal(result.allocation.providerFee, "2000");
  assert.equal(result.previewOnly, true);
  assert.equal(result.recognizedRevenue, false);
  assert.equal(result.financialPostingAuthorized, false);
});

test("seller-collected funds cannot enter platform-held journal", () => {
  assert.throws(
    () => buildPlatformCollectedAccountingPreview({
      ...input,
      collectionMode: "SELLER_COLLECTED",
      providerFee: 0n,
    }),
    { code: "MARKETPLACE_LEDGER_PLATFORM_COLLECTION_REQUIRED" }
  );
});

test("zero-fee allocation remains balanced", () => {
  const result = buildPlatformCollectedAccountingPreview({
    ...input,
    providerFee: 0n,
  });

  assert.equal(result.journal.totalDebits, "100000");
  assert.equal(result.journal.totalCredits, "100000");
  assert.equal(result.journal.entries.length, 3);
});

test("full reversal swaps every debit and credit", () => {
  const original = buildPlatformCollectedAccountingPreview(input);
  const reversal = buildMarketplaceReversalPreview({
    originalJournal: original.journal,
    eventReference: "reverse-test-1",
  });

  assert.equal(reversal.journal.totalDebits, "100000");
  assert.equal(reversal.journal.totalCredits, "100000");
  assert.equal(reversal.reversalExecuted, false);

  for (let i = 0; i < original.journal.entries.length; i++) {
    const before = original.journal.entries[i];
    const after = reversal.journal.entries[i];

    assert.equal(before.accountCode, after.accountCode);
    assert.equal(before.amount, after.amount);
    assert.notEqual(before.side, after.side);
  }
});

test("tampered original totals cannot be reversed", () => {
  const original = buildPlatformCollectedAccountingPreview(input);

  assert.throws(
    () => buildMarketplaceReversalPreview({
      originalJournal: {
        ...original.journal,
        totalCredits: "999999",
      },
      eventReference: "reverse-invalid-1",
    }),
    { code: "MARKETPLACE_LEDGER_ORIGINAL_MISMATCH" }
  );
});

test("large amounts preserve exact integer arithmetic", () => {
  const gross = 90071992547409930n;

  const result = buildPlatformCollectedAccountingPreview({
    ...input,
    grossAmount: gross,
    commissionableAmount: gross,
    providerFee: 0n,
    eventReference: "large-payment-1",
  });

  assert.equal(result.journal.totalDebits, gross.toString());
  assert.equal(result.journal.totalCredits, gross.toString());
});

test("seller-collected commission creates only a provisional receivable", () => {
  const {
    buildSellerCollectedAccountingPreview,
  } = require(
    "../src/modules/marketplace/marketplaceLedgerAccounting"
  );

  const result = buildSellerCollectedAccountingPreview({
    ...input,
    collectionMode: "SELLER_COLLECTED",
    providerFee: 0n,
    eventReference: "seller-preview-1",
  });

  assert.equal(result.allocation.fundsHeldByPlatform, "0");
  assert.equal(result.allocation.commissionAmount, "5000");
  assert.equal(result.journal.totalDebits, "5000");
  assert.equal(result.journal.totalCredits, "5000");
  assert.equal(result.providerPaymentVerified, false);
  assert.equal(result.commissionReceivableAuthorized, false);
  assert.equal(result.recognizedRevenue, false);
  assert.equal(result.financialPostingAuthorized, false);
});

test("seller-collected zero commission creates no receivable", () => {
  const {
    buildSellerCollectedAccountingPreview,
  } = require(
    "../src/modules/marketplace/marketplaceLedgerAccounting"
  );

  const result = buildSellerCollectedAccountingPreview({
    ...input,
    collectionMode: "SELLER_COLLECTED",
    rateBps: 0,
    providerFee: 0n,
    eventReference: "seller-zero-1",
  });

  assert.equal(result.journal, null);
  assert.equal(result.allocation.fundsHeldByPlatform, "0");
  assert.equal(result.financialPostingAuthorized, false);
});

test("seller-collected payment rejects platform provider fees", () => {
  const {
    buildSellerCollectedAccountingPreview,
  } = require(
    "../src/modules/marketplace/marketplaceLedgerAccounting"
  );

  assert.throws(
    () => buildSellerCollectedAccountingPreview({
      ...input,
      collectionMode: "SELLER_COLLECTED",
      eventReference: "seller-fee-1",
    }),
    { code: "MARKETPLACE_SELLER_PROVIDER_FEE_UNSUPPORTED" }
  );
});
