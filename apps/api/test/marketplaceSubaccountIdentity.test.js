"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { inspectMarketplaceSubaccountIdentity: inspect } = require("../src/modules/marketplace/marketplaceSubaccountIdentity");
const owner = () => ({ accountId: "account-A", membershipId: "membership-A", tenantId: "tenant-A" });
const tenant = () => ({ id: "tenant-A", status: "ACTIVE", countryCode: "RW", currencyCode: "RWF" });
const args = () => ({ owner: owner(), tenant: tenant(), providerSubaccountId: "RS_ABCDEF0123456789", storedTenantId: "tenant-A" });
function rejects(edit, code) { const a=args(); edit(a); assert.throws(() => inspect(a), {code}); }
test("valid subaccount identity remains verification-only", () => {
  const result=inspect(args());
  assert.equal(result.tenantId,"tenant-A");
  assert.equal(result.providerSubaccountId,"RS_ABCDEF0123456789");
  assert.equal(Object.isFrozen(result),true);
  for (const field of ["providerOwnershipVerified","providerSubaccountVerified","settlementDestinationVerified","settlementEnabled","splitCheckoutEnabled","payoutEnabled","financialOperationsEnabled"]) assert.equal(result[field],false);
});
test("missing owner fails closed",()=>rejects(a=>{delete a.owner;},"MARKETPLACE_SUBACCOUNT_OWNER_REQUIRED"));
test("missing owner membership fails closed",()=>rejects(a=>{delete a.owner.membershipId;},"MARKETPLACE_SUBACCOUNT_OWNER_REQUIRED"));
test("cross-tenant owner fails closed",()=>rejects(a=>{a.owner.tenantId="tenant-B";},"MARKETPLACE_SUBACCOUNT_TENANT_INVALID"));
test("inactive tenant fails closed",()=>rejects(a=>{a.tenant.status="SUSPENDED";},"MARKETPLACE_SUBACCOUNT_TENANT_INVALID"));
test("stored subaccount for another tenant fails closed",()=>rejects(a=>{a.storedTenantId="tenant-B";},"MARKETPLACE_SUBACCOUNT_TENANT_MISMATCH"));
test("unsupported provider fails closed",()=>rejects(a=>{a.provider="OTHER";},"MARKETPLACE_SUBACCOUNT_PROVIDER_INVALID"));
test("missing provider reference fails closed",()=>rejects(a=>{delete a.providerSubaccountId;},"MARKETPLACE_SUBACCOUNT_ID_INVALID"));
test("malformed provider reference fails closed",()=>rejects(a=>{a.providerSubaccountId="RS_bad";},"MARKETPLACE_SUBACCOUNT_ID_INVALID"));
test("unsupported country fails closed",()=>{const a=args();a.tenant.countryCode="ZZ"; a.tenant.currencyCode="ZZZ";assert.throws(()=>inspect(a), /MARKETPLACE_MARKET_CANDIDATE_UNSUPPORTED/);});
test("wrong country/currency pairing fails closed",()=>{const a=args();a.tenant.currencyCode="KES";assert.throws(()=>inspect(a), /MARKETPLACE_MARKET_CANDIDATE_UNSUPPORTED/);});
test("future African candidates remain disabled",()=>{const a=args();a.tenant.countryCode="KE";a.tenant.currencyCode="KES"; const r=inspect(a);assert.equal(r.splitCheckoutEnabled,false); assert.equal(r.providerSubaccountVerified,false);});
