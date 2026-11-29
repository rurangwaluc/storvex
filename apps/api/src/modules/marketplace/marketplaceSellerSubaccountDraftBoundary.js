"use strict";

/*
 * STORVEX seller-subaccount DRAFT input boundary.
 *
 * Must run after the existing authenticated business
 * membership guard and financial OWNER guard.
 *
 * No database writes, provider calls, verification,
 * split checkout, settlement or payout authorization.
 */

const ID = /^[A-Za-z0-9_-]{1,128}$/;

function deny() {
  const error = new Error(
    "MARKETPLACE_SELLER_SUBACCOUNT_DRAFT_DENIED"
  );
  error.code = error.message;
  throw error;
}

function prepareSellerSubaccountDraft({
  owner,
  tenant,
  body
} = {}) {
  if (
    !owner ||
    !ID.test(owner.accountId || "") ||
    !ID.test(owner.membershipId || "") ||
    !ID.test(owner.tenantId || "")
  ) deny();

  if (
    !tenant ||
    !ID.test(tenant.id || "") ||
    tenant.id !== owner.tenantId ||
    tenant.status !== "ACTIVE" ||
    tenant.countryCode !== "RW" ||
    tenant.currencyCode !== "RWF"
  ) deny();

  // DRAFT registration accepts no browser-controlled
  // tenant, provider identity, status or financial flags.
  // Provider binding happens in a separate trusted stage.
  if (
    body !== undefined &&
    (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      Object.keys(body).length !== 0
    )
  ) deny();

  return Object.freeze({
    source: "AUTHENTICATED_TENANT_OWNER",
    actorAccountId: owner.accountId,
    actorMembershipId: owner.membershipId,
    tenantId: owner.tenantId,
    provider: "FLUTTERWAVE",
    countryCode: "RW",
    currency: "RWF",
    status: "DRAFT",
    providerSubaccountId: null,
    settlementFingerprint: null,
    verificationEvidenceId: null,
    verifiedAt: null,
    splitCheckoutEnabled: false,
    payoutEnabled: false,
    financialOperationsEnabled: false,
    registrationAuthorized: false,
    persistenceAuthorized: false,
    reviewOnly: true
  });
}

module.exports = Object.freeze({
  prepareSellerSubaccountDraft
});
