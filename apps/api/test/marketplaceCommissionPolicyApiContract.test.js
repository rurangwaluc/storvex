"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parsePolicyDraft, parsePolicyApproval } = require(
  "../src/modules/marketplace/marketplaceCommissionPolicyApiContract"
);
const owner = Object.freeze({ platformUserId: "owner1", role: "PLATFORM_OWNER",
  isActive: true, transactionRevalidationRequired: true });
const draft = Object.freeze({ tenantId: "tenant1", countryCode: "RW",
  currency: "RWF", commissionBase: "ITEM_SUBTOTAL", rateBps: 1500 });
test("accepts explicit Rwanda draft, without approval", () => {
  const result = parsePolicyDraft(draft, owner);
  assert.equal(result.status, "DRAFT");
  assert.equal(result.rateBps, 1500);
  assert.ok(Object.isFrozen(result));
});
for (const [label, mutation] of [
  ["client approver", { approvedByPlatformUserId: "owner1" }],
  ["unknown field", { extra: true }],
  ["unsafe rate", { rateBps: 10001 }],
  ["fractional rate", { rateBps: 3.5 }],
  ["negative rate", { rateBps: -1 }],
  ["string rate", { rateBps: "500" }],
  ["non-Rwanda country", { countryCode: "KE" }],
  ["non-Rwanda currency", { currency: "KES" }],
  ["alternate commission base", { commissionBase: "GROSS" }],
  ["invalid tenant", { tenantId: "tenant 1" }],
  ["attempted status", { status: "APPROVED" }],
  ["attempted version", { version: 10 }],
]) {
  test(`draft rejects ${label}`, () => {
    assert.throws(() => parsePolicyDraft({ ...draft, ...mutation }, owner));
  });
}
for (const role of ["PLATFORM_ADMIN", "TENANT_OWNER", "PLATFORM_OWNER ", "platform_owner"]) {
  test(`rejects actor role ${role}`, () => {
    assert.throws(() => parsePolicyDraft(draft, { ...owner, role }));
  });
}
test("rejects inactive owner or missing transactional revalidation", () => {
  assert.throws(() => parsePolicyDraft(draft, { ...owner, isActive: false }));
  assert.throws(() => parsePolicyDraft(draft,
    { ...owner, transactionRevalidationRequired: false }));
});
test("approval requires matching explicit tenant and future canonical UTC time", () => {
  const input = { tenantId: "tenant1", effectiveFrom: "2026-12-01T00:00:00.000Z" };
  assert.equal(parsePolicyApproval(input, owner, "tenant1", new Date("2026-11-02T00:00:00Z"))
    .tenantId, "tenant1");
  assert.throws(() => parsePolicyApproval(input, owner, "tenant2", new Date("2026-11-02T00:00:00Z")));
  assert.throws(() => parsePolicyApproval(input, owner, "tenant1", new Date("2026-12-01T00:00:00Z")));
  assert.throws(() => parsePolicyApproval({ ...input, effectiveFrom: "2026-12-01" }, owner, "tenant1"));
  assert.throws(() => parsePolicyApproval({ ...input, nonce: "client" }, owner, "tenant1"));
});
