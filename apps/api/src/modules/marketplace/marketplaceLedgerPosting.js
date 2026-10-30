"use strict";

/*
 * STORVEX Marketplace legacy ledger posting interface.
 *
 * DISABLED: This interface previously accepted enabled:true
 * from its caller and used ordinary Prisma table writes.
 *
 * The ledger's protected table ownership and RLS policies
 * require a separately authorized posting mechanism.
 *
 * Do not restore caller-controlled enablement or direct
 * Prisma financial writes in this module.
 *
 * This module performs no database or provider operations.
 */

function postMarketplaceLedgerJournal() {
  const error = new Error(
    "MARKETPLACE_LEDGER_POSTING_DISABLED"
  );

  error.code = "MARKETPLACE_LEDGER_POSTING_DISABLED";

  return Promise.reject(error);
}

module.exports = Object.freeze({
  postMarketplaceLedgerJournal,
});
