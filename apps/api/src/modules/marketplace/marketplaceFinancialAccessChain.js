"use strict";

/*
 * Marketplace settlement-configuration authorization boundary, NOT a route.
 * Reuses account-session membership authorization and then enforces OWNER.
 * No database schema mutation, payment execution, or Flutterwave API calls.
 * Callers must mount the resulting middleware in this order before any handler.
 */
const {
  createBusinessAccessGuard,
} = require("../auth/businessAccess.guard");
const {
  requireMarketplaceFinancialOwner,
} = require("./marketplaceFinancialOwnerGuard");

function createMarketplaceFinancialAccessChain({
  prisma,
  accountSessions,
  membershipResolver,
} = {}) {
  if (!prisma || typeof accountSessions?.authenticate !== "function" ||
      typeof membershipResolver !== "function") {
    throw new TypeError("MARKETPLACE_FINANCIAL_ACCESS_DEPENDENCIES_REQUIRED");
  }
  const authenticateMembership = createBusinessAccessGuard({
    prisma,
    accountSessions,
    membershipResolver,
  });
  return Object.freeze([
    authenticateMembership,
    requireMarketplaceFinancialOwner,
  ]);
}

module.exports = Object.freeze({ createMarketplaceFinancialAccessChain });
