"use strict";

/*
 * STORVEX Marketplace financial owner authorization.
 * Mount ONLY after createBusinessAccessGuard, which authenticates the
 * account session and resolves fresh active account/tenant membership.
 * No payment, bank-account, ledger, or provider operations live here.
 * This is not a standalone authentication middleware.
 */
function deny(res, status, code) {
  res.set("Cache-Control", "no-store");
  return res.status(status).json({ code });
}

function requireMarketplaceFinancialOwner(req, res, next) {
  res.set("Cache-Control", "no-store");
  const access = req?.storvexBusinessAccess;
  const selectedTenant = req?.params?.tenantId;

  if (!access || typeof access !== "object") {
    return deny(res, 401, "MARKETPLACE_FINANCIAL_AUTH_REQUIRED");
  }
  if (typeof selectedTenant !== "string" || !selectedTenant.trim()) {
    return deny(res, 400, "MARKETPLACE_FINANCIAL_TENANT_REQUIRED");
  }
  if (
    typeof access.accountId !== "string" || !access.accountId.trim() ||
    typeof access.membershipId !== "string" || !access.membershipId.trim() ||
    typeof access.tenantId !== "string" || access.tenantId !== selectedTenant ||
    access.role !== "OWNER"
  ) {
    return deny(res, 403, "MARKETPLACE_FINANCIAL_OWNER_REQUIRED");
  }

  // Fail closed on conflicting identity hints; financial target comes ONLY
  // from the authenticated route's selected tenant and verified membership.
  if (
    (Object.hasOwn(req?.body || {}, "tenantId") && req.body.tenantId !== selectedTenant) ||
    (Object.hasOwn(req?.query || {}, "tenantId") && req.query.tenantId !== selectedTenant)
  ) {
    return deny(res, 403, "MARKETPLACE_FINANCIAL_TENANT_MISMATCH");
  }

  req.marketplaceFinancialOwner = Object.freeze({
    accountId: access.accountId,
    membershipId: access.membershipId,
    tenantId: selectedTenant,
  });
  return next();
}

module.exports = Object.freeze({ requireMarketplaceFinancialOwner });
