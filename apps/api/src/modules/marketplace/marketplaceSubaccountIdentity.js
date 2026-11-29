"use strict";
/*
 * Read-only, provider-independent identity contract for a future
 * Flutterwave Marketplace seller subaccount. NOT an authorization
 * to open, link, replace, charge, split, settle, or pay out money.
 * Provider IDs and verification outcomes must later originate from
 * trusted server-side provider verification and database evidence.
 */
const { getMarketplaceMarketCandidate } = require("./marketplaceMarketRegistry");
function fail(code) { const error = new Error(code); error.code = code; throw error; }
function exactId(value) { return typeof value === "string" && value.length > 0 && value.trim() === value && !/\s/.test(value); }
function inspectMarketplaceSubaccountIdentity({
  owner,
  tenant,
  provider = "FLUTTERWAVE",
  providerSubaccountId,
  storedTenantId,
} = {}) {
  if (!owner || !exactId(owner.accountId) || !exactId(owner.membershipId) || !exactId(owner.tenantId))
    fail("MARKETPLACE_SUBACCOUNT_OWNER_REQUIRED");
  if (!tenant || !exactId(tenant.id) || tenant.id !== owner.tenantId || tenant.status !== "ACTIVE")
    fail("MARKETPLACE_SUBACCOUNT_TENANT_INVALID");
  if (provider !== "FLUTTERWAVE") fail("MARKETPLACE_SUBACCOUNT_PROVIDER_INVALID");
  if (storedTenantId !== undefined && storedTenantId !== tenant.id)
    fail("MARKETPLACE_SUBACCOUNT_TENANT_MISMATCH");
  if (typeof providerSubaccountId !== "string" || !/^RS_[A-Za-z0-9]{12,100}$/.test(providerSubaccountId))
    fail("MARKETPLACE_SUBACCOUNT_ID_INVALID");
  const market = getMarketplaceMarketCandidate(tenant.countryCode, tenant.currencyCode);
  return Object.freeze({
    tenantId: tenant.id,
    provider,
    providerSubaccountId,
    countryCode: market.countryCode,
    currency: market.currency,
    candidateOnly: true,
    identityShapeValid: true,
    providerOwnershipVerified: false,
    providerSubaccountVerified: false,
    settlementDestinationVerified: false,
    settlementEnabled: false,
    splitCheckoutEnabled: false,
    payoutEnabled: false,
    financialOperationsEnabled: false,
  });
}
module.exports = Object.freeze({ inspectMarketplaceSubaccountIdentity });
