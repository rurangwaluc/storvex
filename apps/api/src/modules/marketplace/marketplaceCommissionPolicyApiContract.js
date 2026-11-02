"use strict";

/* BE-04 input boundary. No routes, database access or financial activation. */
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const FIELDS = Object.freeze([
  "tenantId", "countryCode", "currency", "commissionBase", "rateBps",
]);
function fail(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}
function plain(value) {
  return value !== null && typeof value === "object" &&
    !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}
function exactFields(input, fields) {
  return plain(input) && Object.keys(input).length === fields.length &&
    fields.every(field => Object.hasOwn(input, field));
}
function validId(value) {
  return typeof value === "string" && ID.test(value);
}
function validTimestamp(value) {
  return typeof value === "string" && ISO.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value;
}
function trustedOwner(actor) {
  if (!plain(actor) || !validId(actor.platformUserId) ||
      actor.role !== "PLATFORM_OWNER" || actor.isActive !== true ||
      actor.transactionRevalidationRequired !== true) {
    fail("MARKETPLACE_COMMISSION_PLATFORM_OWNER_REQUIRED");
  }
  return actor.platformUserId;
}
function parsePolicyDraft(input, actor) {
  trustedOwner(actor);
  if (!exactFields(input, FIELDS) || !validId(input.tenantId) ||
      input.countryCode !== "RW" || input.currency !== "RWF" ||
      input.commissionBase !== "ITEM_SUBTOTAL" ||
      !Number.isSafeInteger(input.rateBps) ||
      input.rateBps < 0 || input.rateBps > 10000) {
    fail("MARKETPLACE_COMMISSION_POLICY_DRAFT_INVALID");
  }
  return Object.freeze({ ...input, status: "DRAFT" });
}
function parsePolicyApproval(input, actor, expectedTenantId, now = new Date()) {
  trustedOwner(actor);
  if (!validId(expectedTenantId) || !exactFields(input, ["tenantId", "effectiveFrom"]) ||
      input.tenantId !== expectedTenantId ||
      !validTimestamp(input.effectiveFrom) ||
      !(now instanceof Date) || !Number.isFinite(now.getTime()) ||
      Date.parse(input.effectiveFrom) <= now.getTime()) {
    fail("MARKETPLACE_COMMISSION_POLICY_APPROVAL_INVALID");
  }
  return Object.freeze({ tenantId: expectedTenantId,
    effectiveFrom: new Date(input.effectiveFrom) });
}
module.exports = Object.freeze({ parsePolicyDraft, parsePolicyApproval });
