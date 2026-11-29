"use strict";

/*
 * STORVEX DB-01-P1
 * Review-only seller payable calculator.
 * Inputs must be independently verified before use.
 * No settlement or payout authority.
 */

const MAX = (1n << 63n) - 1n;

function amount(value) {
  if (
    typeof value !== "bigint" ||
    value <= 0n ||
    value > MAX
  ) {
    throw new Error("Invalid exact-money ledger amount");
  }
  return value;
}

function calculateSellerPayableDraft({
  tenantId,
  currency,
  policy,
  ledgerEvents,
  sellerPayableAccountCode,
}) {
  if (!tenantId || currency !== "RWF") {
    throw new Error("Invalid tenant or currency");
  }

  if (
    !policy ||
    policy.tenantId !== tenantId ||
    policy.currency !== currency ||
    policy.status !== "APPROVED" ||
    !policy.approvedAt ||
    !policy.approvedByPlatformUserId
  ) {
    throw new Error("Approved policy required");
  }

  if (
    !sellerPayableAccountCode ||
    typeof sellerPayableAccountCode !== "string"
  ) {
    throw new Error("Seller payable account mapping required");
  }

  if (
    !Array.isArray(ledgerEvents) ||
    ledgerEvents.length === 0
  ) {
    throw new Error("Posted ledger evidence required");
  }

  let debit = 0n;
  let credit = 0n;
  const seen = new Set();

  for (const event of ledgerEvents) {
    if (
      !event ||
      !event.id ||
      seen.has(event.id) ||
      event.tenantId !== tenantId ||
      event.currency !== currency ||
      event.status !== "POSTED" ||
      !event.postedAt ||
      !Array.isArray(event.entries) ||
      event.entries.length < 2
    ) {
      throw new Error("Invalid posted ledger evidence");
    }

    seen.add(event.id);

    let eventDebit = 0n;
    let eventCredit = 0n;

    for (const entry of event.entries) {
      if (entry.tenantId !== tenantId) {
        throw new Error("Cross-tenant ledger entry");
      }

      const value = amount(entry.amount);

      if (entry.side === "DEBIT") {
        eventDebit += value;
      } else if (entry.side === "CREDIT") {
        eventCredit += value;
      } else {
        throw new Error("Invalid ledger side");
      }

      if (entry.accountCode === sellerPayableAccountCode) {
        if (entry.side === "DEBIT") {
          debit += value;
        } else {
          credit += value;
        }
      }
    }

    if (eventDebit !== eventCredit) {
      throw new Error("Unbalanced posted ledger event");
    }
  }

  const payable = credit - debit;

  if (payable < 0n || payable > MAX) {
    throw new Error("Invalid seller payable balance");
  }

  return Object.freeze({
    tenantId,
    currency,
    payable,
    evidenceEventCount: seen.size,
    reviewOnly: true,
    settlementApprovalAllowed: false,
    payoutAllowed: false,
  });
}

module.exports = { calculateSellerPayableDraft };
