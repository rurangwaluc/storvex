"use strict";

const {
  calculateSellerPayableDraft,
} = require("./marketplaceSellerPayableDraft");

function requiredString(value, name) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${name} required`);
  }
  return value;
}

function calculateRequestPayableDraft({
  tenantId,
  requestId,
  currency,
  policy,
  ledgerEvents,
  sellerPayableAccountCode,
}) {
  requiredString(tenantId, "tenantId");
  requiredString(requestId, "requestId");

  if (!Array.isArray(ledgerEvents) || !ledgerEvents.length) {
    throw new Error("Posted ledger events required");
  }

  if (
    !policy ||
    !Number.isSafeInteger(policy.version) ||
    policy.version < 1 ||
    !Number.isSafeInteger(policy.rateBps) ||
    policy.rateBps < 0 ||
    policy.rateBps > 10000 ||
    policy.countryCode !== "RW" ||
    policy.commissionBase !== "ITEM_SUBTOTAL"
  ) {
    throw new Error("Invalid commission policy snapshot");
  }

  const seenEntries = new Set();

  for (const event of ledgerEvents) {
    if (
      !event ||
      event.tenantId !== tenantId ||
      event.requestId !== requestId ||
      event.currency !== currency ||
      event.status !== "POSTED" ||
      !event.postedAt
    ) {
      throw new Error("Ledger event request binding mismatch");
    }

    requiredString(event.id, "event.id");
    requiredString(event.eventReference, "eventReference");

    if (!Array.isArray(event.entries)) {
      throw new Error("Ledger entries required");
    }

    for (const entry of event.entries) {
      if (
        !entry ||
        entry.eventId !== event.id ||
        entry.tenantId !== tenantId
      ) {
        throw new Error("Ledger entry parent binding mismatch");
      }

      const id = requiredString(entry.id, "entry.id");

      if (seenEntries.has(id)) {
        throw new Error("Duplicate ledger entry");
      }

      seenEntries.add(id);
      requiredString(entry.accountCode, "accountCode");
    }
  }

  const result = calculateSellerPayableDraft({
    tenantId,
    currency,
    policy,
    ledgerEvents,
    sellerPayableAccountCode,
  });

  return Object.freeze({
    ...result,
    requestId,
    evidenceEntryCount: seenEntries.size,
    authoritativeEvidenceVerified: false,
    settlementApprovalAllowed: false,
    payoutAllowed: false,
  });
}

module.exports = {
  calculateRequestPayableDraft,
};
