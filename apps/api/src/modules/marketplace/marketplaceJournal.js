"use strict";

/*
 * STORVEX Marketplace journal validation.
 *
 * Pure in-memory validation. No posting, persistence,
 * provider calls, revenue recognition or balance mutation.
 *
 * Account identifiers are supplied by an authorized caller.
 * Business-specific posting rules must be implemented
 * and validated separately.
 */

const {
  exactAmount,
  requireMoneyPolicy,
} = require("./marketplaceMoney");

const SIDES = Object.freeze({
  DEBIT: "DEBIT",
  CREDIT: "CREDIT",
});

function journalError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

function requireReference(value, code) {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9_:/.-]{0,127}$/.test(value)
  ) {
    throw journalError(code);
  }

  return value;
}

function buildMarketplaceJournal({
  countryCode,
  currency,
  eventReference,
  eventType,
  entries,
} = {}) {
  const market = requireMoneyPolicy(
    countryCode,
    currency
  );

  const reference = requireReference(
    eventReference,
    "MARKETPLACE_JOURNAL_REFERENCE_INVALID"
  );

  const type = requireReference(
    eventType,
    "MARKETPLACE_JOURNAL_TYPE_INVALID"
  );

  if (
    !Array.isArray(entries) ||
    entries.length < 2 ||
    entries.length > 100
  ) {
    throw journalError(
      "MARKETPLACE_JOURNAL_ENTRIES_INVALID"
    );
  }

  let totalDebits = 0n;
  let totalCredits = 0n;

  const normalized = entries.map((entry, index) => {
    if (
      !entry ||
      typeof entry !== "object" ||
      Array.isArray(entry)
    ) {
      throw journalError(
        "MARKETPLACE_JOURNAL_ENTRY_INVALID"
      );
    }

    const accountCode = requireReference(
      entry.accountCode,
      "MARKETPLACE_JOURNAL_ACCOUNT_INVALID"
    );

    if (!Object.values(SIDES).includes(entry.side)) {
      throw journalError(
        "MARKETPLACE_JOURNAL_SIDE_INVALID"
      );
    }

    const amount = exactAmount(
      entry.amount,
      { allowZero: false }
    );

    if (entry.side === SIDES.DEBIT) {
      totalDebits += amount;
    } else {
      totalCredits += amount;
    }

    return Object.freeze({
      lineNumber: index + 1,
      accountCode,
      side: entry.side,
      amount: amount.toString(),
    });
  });

  if (
    totalDebits === 0n ||
    totalCredits === 0n ||
    totalDebits !== totalCredits
  ) {
    throw journalError(
      "MARKETPLACE_JOURNAL_UNBALANCED"
    );
  }

  return Object.freeze({
    countryCode: market.countryCode,
    currency: market.currency,
    eventReference: reference,
    eventType: type,
    totalDebits: totalDebits.toString(),
    totalCredits: totalCredits.toString(),
    entries: Object.freeze(normalized),
  });
}

module.exports = {
  SIDES,
  buildMarketplaceJournal,
};
