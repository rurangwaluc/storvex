"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { inspectSubaccountTransition: inspect, STATUSES } = require("../src/modules/marketplace/marketplaceSubaccountLifecycle");
const actor = () => ({ accountId: "account-A", membershipId: "member-A", tenantId: "tenant-A" });
const base = () => ({ currentStatus: "DRAFT", nextStatus: "PENDING_VERIFICATION", tenantId: "tenant-A", storedTenantId: "tenant-A", actor: actor() });
function fails(change, code) { const args = base(); change(args); assert.throws(() => inspect(args), { code }); }
test("draft can propose verification review without activating payments", () => {
  const result = inspect(base());
  assert.equal(result.proposedStatus, STATUSES.PENDING_VERIFICATION);
  assert.equal(Object.isFrozen(result), true);
  for (const flag of ["evidenceIndependentlyVerified", "providerOwnershipVerified", "settlementDestinationVerified", "splitCheckoutEnabled", "payoutEnabled", "financialOperationsEnabled"]) assert.equal(result[flag], false);
});
test("pending to verified requires explicitly described provider-read evidence but does not authenticate it", () => {
  const args = base(); args.currentStatus = "PENDING_VERIFICATION"; args.nextStatus = "VERIFIED";
  args.evidence = {source:"SERVER_PROVIDER_READ", tenantId:"tenant-A", reference:"check-1"};
  const result = inspect(args);
  assert.equal(result.proposedStatus, "VERIFIED");
  assert.equal(result.evidenceIndependentlyVerified, false);
  assert.equal(result.financialOperationsEnabled, false);
});
test("pending to suspended is allowed for review", () => { const a=base(); a.currentStatus="PENDING_VERIFICATION";a.nextStatus="SUSPENDED";assert.equal(inspect(a).proposedStatus,"SUSPENDED"); });
test("verified to suspended is allowed for review", () => { const a=base(); a.currentStatus="VERIFIED";a.nextStatus="SUSPENDED";assert.equal(inspect(a).proposedStatus,"SUSPENDED"); });
test("verified to replaced is allowed for review", () => { const a=base(); a.currentStatus="VERIFIED";a.nextStatus="REPLACED";assert.equal(inspect(a).proposedStatus,"REPLACED"); });
test("suspended can only re-enter verification or be replaced", () => { const a=base(); a.currentStatus="SUSPENDED";assert.equal(inspect(a).proposedStatus,"PENDING_VERIFICATION"); a.nextStatus="REPLACED"; assert.equal(inspect(a).proposedStatus,"REPLACED"); });
test("replaced is terminal", () => fails(a=>{a.currentStatus="REPLACED"},"MARKETPLACE_SUBACCOUNT_TRANSITION_FORBIDDEN"));
test("cannot mark draft as verified", () => fails(a=>{a.nextStatus="VERIFIED"},"MARKETPLACE_SUBACCOUNT_TRANSITION_FORBIDDEN"));
test("cannot skip or repeat transition", () => fails(a=>{a.nextStatus="DRAFT"},"MARKETPLACE_SUBACCOUNT_TRANSITION_FORBIDDEN"));
test("unknown status fails closed", () => fails(a=>{a.currentStatus="ENABLED"},"MARKETPLACE_SUBACCOUNT_STATUS_INVALID"));
test("cross-tenant stored record rejected", () => fails(a=>{a.storedTenantId="tenant-B"},"MARKETPLACE_SUBACCOUNT_TENANT_MISMATCH"));
test("cross-tenant actor rejected", () => fails(a=>{a.actor.tenantId="tenant-B"},"MARKETPLACE_SUBACCOUNT_OWNER_REQUIRED"));
test("missing owner membership rejected", () => fails(a=>{delete a.actor.membershipId},"MARKETPLACE_SUBACCOUNT_OWNER_REQUIRED"));
test("verification proposal without evidence rejected", () => fails(a=>{a.currentStatus="PENDING_VERIFICATION";a.nextStatus="VERIFIED"},"MARKETPLACE_SUBACCOUNT_VERIFICATION_EVIDENCE_REQUIRED"));
test("provider evidence for different tenant rejected", () => fails(a=>{a.currentStatus="PENDING_VERIFICATION";a.nextStatus="VERIFIED";a.evidence={source:"SERVER_PROVIDER_READ",tenantId:"tenant-B",reference:"check-1"}},"MARKETPLACE_SUBACCOUNT_VERIFICATION_EVIDENCE_REQUIRED"));
test("client-sourced verification evidence rejected", () => fails(a=>{a.currentStatus="PENDING_VERIFICATION";a.nextStatus="VERIFIED";a.evidence={source:"CLIENT",tenantId:"tenant-A",reference:"check-1"}},"MARKETPLACE_SUBACCOUNT_VERIFICATION_EVIDENCE_REQUIRED"));
test("cannot override review-only mode", () => fails(a=>{a.reviewOnly=false},"MARKETPLACE_SUBACCOUNT_REVIEW_ONLY"));
