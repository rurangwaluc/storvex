"use strict";
/* WEB-05: disabled-by-default, read-only assembly of the protected SQL reader.
 * This service is NOT an HTTP route and must never be called with request-body
 * ownership information. Its owner and session token must come from the
 * server's independently verified OWNER session context. The SQL function
 * must revalidate them under a live transaction lock.
 */
const { unavailable } = require("./marketplaceWeb05SellerFinancialBoundary");
const { createProtectedSellerFinancialRead } = require("./marketplaceWeb05ProtectedRead");

const FLAG = "STORVEX_WEB05_FINANCIAL_READ_ENABLED";

function createWeb05SellerFinancialService({
  enabled = false,
  db,
} = {}) {
  // Fail closed: never make a database connection while disabled.
  const reader = enabled === true && db && typeof db.$queryRaw === "function"
    ? createProtectedSellerFinancialRead({ db, enabled: true })
    : null;
  return Object.freeze({
    async readForOwner({ owner, sessionToken, requestId } = {}) {
      if (!reader) return unavailable();
      return reader.read({ owner, sessionToken, requestId });
    },
  });
}

let productionService;
async function readWeb05SellerFinancialForOwner(context) {
  // Evaluate the flag on every invocation. Never initialize the restricted DB
  // while disabled, including in server startups and unit tests.
  if (process.env[FLAG] !== "true") return unavailable();
  try {
    if (!productionService) {
      const { getWeb05RestrictedDb } = require("./marketplaceWeb05RestrictedDb");
      productionService = createWeb05SellerFinancialService({
        enabled: true,
        db: getWeb05RestrictedDb(),
      });
    }
    return await productionService.readForOwner(context);
  } catch {
    return unavailable();
  }
}

module.exports = Object.freeze({
  createWeb05SellerFinancialService,
  readWeb05SellerFinancialForOwner,
});
