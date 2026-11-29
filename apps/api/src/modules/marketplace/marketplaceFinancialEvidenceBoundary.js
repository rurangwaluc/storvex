"use strict";

/*
 * STORVEX Marketplace financial evidence boundary.
 *
 * Seller POS payment records and commission proposals are
 * NOT independent settlement or posting authorization.
 *
 * This module is deliberately fail-closed.
 * It never grants financial permission or writes money.
 *
 * Future payment posting requires a separate trusted
 * authorization and provider-verification implementation.
 */

function deny(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function requireVerifiedFinancialEvidence(input) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input)
  ) {
    deny("MARKETPLACE_FINANCIAL_EVIDENCE_REQUIRED");
  }

  if (
    input.collectionMode === "SELLER_COLLECTED" ||
    input.sellerPaymentRecorded === true ||
    input.assessmentOnly === true ||
    input.proposalOnly === true ||
    input.commissionPolicyApproved === false ||
    input.externalSettlementVerified === false ||
    input.postingAuthorized === false
  ) {
    deny("MARKETPLACE_FINANCIAL_EVIDENCE_NOT_SETTLED");
  }

  /*
   * Boolean claims or user-provided evidence are insufficient.
   * A future trusted service must verify authoritative payment,
   * commission policy, ownership, replay protection and identity
   * within the approved financial boundary.
   */
  deny("MARKETPLACE_FINANCIAL_VERIFICATION_NOT_IMPLEMENTED");
}

module.exports = Object.freeze({
  requireVerifiedFinancialEvidence,
});
