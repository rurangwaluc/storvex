"use strict";
/*
 * Marketplace seller-subaccount lifecycle POLICY ONLY.
 * No persistence, no provider calls, no checkout, no settlement authorization.
 * These labels describe a proposed record's review state, never provider truth.
 */
const STATUSES = Object.freeze({
  DRAFT: "DRAFT",
  PENDING_VERIFICATION: "PENDING_VERIFICATION",
  VERIFIED: "VERIFIED",
  SUSPENDED: "SUSPENDED",
  REPLACED: "REPLACED",
});
const ALLOWED = Object.freeze({
  DRAFT: Object.freeze(["PENDING_VERIFICATION"]),
  PENDING_VERIFICATION: Object.freeze(["VERIFIED", "SUSPENDED"]),
  VERIFIED: Object.freeze(["SUSPENDED", "REPLACED"]),
  SUSPENDED: Object.freeze(["PENDING_VERIFICATION", "REPLACED"]),
  REPLACED: Object.freeze([]),
});
function reject(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}
function validId(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}
function inspectSubaccountTransition({
  currentStatus, nextStatus, tenantId, storedTenantId,
  actor, evidence, reviewOnly = true,
} = {}) {
  if (reviewOnly !== true) reject("MARKETPLACE_SUBACCOUNT_REVIEW_ONLY");
  if (!validId(tenantId) || tenantId !== storedTenantId) {
    reject("MARKETPLACE_SUBACCOUNT_TENANT_MISMATCH");
  }
  // The actor must be supplied from the *already verified* financial-owner
  // authorization chain, never extracted from client-provided body fields.
  if (!actor || !validId(actor.accountId) || !validId(actor.membershipId) || actor.tenantId !== tenantId) {
    reject("MARKETPLACE_SUBACCOUNT_OWNER_REQUIRED");
  }
  if (!Object.hasOwn(STATUSES, currentStatus) || !Object.hasOwn(STATUSES, nextStatus)) {
    reject("MARKETPLACE_SUBACCOUNT_STATUS_INVALID");
  }
  if (!ALLOWED[currentStatus].includes(nextStatus)) {
    reject("MARKETPLACE_SUBACCOUNT_TRANSITION_FORBIDDEN");
  }
  // A VERIFIED proposal requires separate evidence of a provider read,
  // but this policy does not authenticate that evidence. Persistence must
  // re-verify it server-side under authenticated transaction controls.
  if (nextStatus === "VERIFIED") {
    if (!evidence || evidence.source !== "SERVER_PROVIDER_READ" ||
        evidence.tenantId !== tenantId || !validId(evidence.reference)) {
      reject("MARKETPLACE_SUBACCOUNT_VERIFICATION_EVIDENCE_REQUIRED");
    }
  }
  return Object.freeze({
    tenantId, currentStatus, proposedStatus: nextStatus,
    actorAccountId: actor.accountId,
    actorMembershipId: actor.membershipId,
    reviewOnly: true,
    evidenceIndependentlyVerified: false,
    providerOwnershipVerified: false,
    settlementDestinationVerified: false,
    splitCheckoutEnabled: false,
    payoutEnabled: false,
    financialOperationsEnabled: false,
  });
}
module.exports = Object.freeze({ STATUSES, inspectSubaccountTransition });
