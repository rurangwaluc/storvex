"use strict";

const {
  resolveMarketplaceCommissionPolicy,
} = require("./marketplaceCommissionPolicyResolver");

const {
  bindFinancialEvidenceDraft,
} = require("./marketplaceFinancialEvidenceBindingDraft");

function fail(reason) {
  const error = new Error(
    `MARKETPLACE_POLICY_BINDING_REVIEW: ${reason}`
  );
  error.code = "MARKETPLACE_POLICY_BINDING_REVIEW_REJECTED";
  throw error;
}

function validTime(value) {
  return value instanceof Date &&
    Number.isFinite(value.getTime());
}

async function reconcileFinancialPolicyBindingReview({
  tx,
  tenantId,
  requestId,
  effectiveAt,
  policy,
  ledgerEvents,
  sellerPayableAccountCode,
} = {}) {
  if (!validTime(effectiveAt)) {
    fail("TRUSTED_EFFECTIVE_TIME_REQUIRED");
  }

  if (
    !tx ||
    typeof tx.marketplaceCommissionPolicy?.findMany !== "function"
  ) {
    fail("FINANCIAL_TRANSACTION_REQUIRED");
  }

  if (!policy || typeof policy !== "object") {
    fail("POLICY_REQUIRED");
  }

  const selected = await resolveMarketplaceCommissionPolicy({
    tx,
    tenantId,
    effectiveAt,
  });

  if (
    policy.id !== selected.policyId ||
    policy.tenantId !== selected.tenantId ||
    policy.version !== selected.version ||
    policy.countryCode !== selected.countryCode ||
    policy.currency !== selected.currency ||
    policy.commissionBase !== selected.commissionBase ||
    policy.rateBps !== selected.rateBps ||
    !validTime(policy.approvedAt) ||
    !validTime(policy.effectiveFrom) ||
    policy.approvedAt.toISOString() !== selected.approvedAt ||
    policy.effectiveFrom.toISOString() !== selected.effectiveFrom
  ) {
    fail("POLICY_RESOLUTION_MISMATCH");
  }

  const evidence = bindFinancialEvidenceDraft({
    tenantId,
    requestId,
    sellerPayableAccountCode,
    policy,
    ledgerEvents,
  });

  return Object.freeze({
    ...evidence,
    policyResolutionConsistent: true,
    reviewOnly: true,
    authoritativeEvidenceVerified: false,
    settlementApprovalAllowed: false,
    payoutAllowed: false,
    postingAuthorized: false,
  });
}

module.exports = Object.freeze({
  reconcileFinancialPolicyBindingReview,
});
