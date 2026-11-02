"use strict";

const { exactAmount } = require("./marketplaceMoney");
const {
  verifyMarketplaceRecordedPayment,
} = require("./marketplacePaymentEvidence");
const {
  prepareSellerCommissionProposal,
} = require("./marketplaceSellerCommissionProposal");

/*
 * Read-only assessment for a completed, seller-collected Marketplace order.
 *
 * Verifies seller/tenant, order, linked sale and recorded POS payments.
 * An explicitly supplied policy reference and rate are NOT policy approval.
 * Recorded POS payments are NOT independent external settlement evidence.
 *
 * No writes, revenue recognition, receivable, payout or posting authority.
 */
function failure(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

async function assessSellerCollectedCommission({
  tx,
  tenantId,
  requestId,
  eventReference,
  countryCode,
  currency,
  grossAmount,
  commissionableAmount,
  rateBps,
  policyReference,
} = {}) {
  // This verifier calls verifySellerCommissionOrder in the same tx.
  const evidence = await verifyMarketplaceRecordedPayment({
    tx,
    tenantId,
    requestId,
  });

  if (
    evidence.tenantId !== tenantId ||
    evidence.requestId !== requestId ||
    typeof evidence.saleId !== "string" ||
    !evidence.saleId ||
    evidence.collectionMode !== "SELLER_COLLECTED" ||
    evidence.sellerPaymentRecorded !== true ||
    evidence.externalSettlementVerified !== false ||
    evidence.commissionPolicyApproved !== false ||
    evidence.postingAuthorized !== false ||
    !Number.isSafeInteger(evidence.recordedPaymentCount) ||
    evidence.recordedPaymentCount < 1
  ) {
    throw failure("MARKETPLACE_ASSESSMENT_EVIDENCE_INVALID");
  }

  if (
    countryCode !== evidence.countryCode ||
    currency !== evidence.currency
  ) {
    throw failure("MARKETPLACE_ASSESSMENT_MARKET_MISMATCH");
  }

  let authoritativeGross;
  let suppliedGross;
  try {
    authoritativeGross = exactAmount(evidence.recordedGrossAmount, {
      allowZero: false,
    });
    suppliedGross = exactAmount(grossAmount, { allowZero: false });
  } catch {
    throw failure("MARKETPLACE_ASSESSMENT_GROSS_INVALID");
  }

  if (suppliedGross !== authoritativeGross) {
    throw failure("MARKETPLACE_ASSESSMENT_GROSS_MISMATCH");
  }

  // Only the verified gross is forwarded; the commission base/rate/policy
  // must be explicitly supplied and remain unapproved review inputs.
  const proposal = prepareSellerCommissionProposal({
    tenantId: evidence.tenantId,
    requestId: evidence.requestId,
    eventReference,
    countryCode: evidence.countryCode,
    currency: evidence.currency,
    grossAmount: evidence.recordedGrossAmount,
    commissionableAmount,
    rateBps,
    policyReference,
  });

  if (
    proposal.proposalOnly !== true ||
    proposal.tenantId !== evidence.tenantId ||
    proposal.requestId !== evidence.requestId ||
    proposal.countryCode !== evidence.countryCode ||
    proposal.currency !== evidence.currency ||
    proposal.collectionMode !== "SELLER_COLLECTED" ||
    proposal.grossAmount !== authoritativeGross.toString() ||
    proposal.platformFundsHeld !== "0" ||
    proposal.commissionRecognized !== false ||
    proposal.receivableRecorded !== false ||
    proposal.postingAuthorized !== false
  ) {
    throw failure("MARKETPLACE_ASSESSMENT_PROPOSAL_INVALID");
  }

  return Object.freeze({
    assessmentOnly: true,
    tenantId: evidence.tenantId,
    requestId: evidence.requestId,
    saleId: evidence.saleId,
    countryCode: evidence.countryCode,
    currency: evidence.currency,
    collectionMode: "SELLER_COLLECTED",
    recordedGrossAmount: authoritativeGross.toString(),
    recordedPaymentCount: evidence.recordedPaymentCount,
    sellerPaymentRecorded: true,
    sellerCollectionVerified: false,
    externalSettlementVerified: false,
    commissionBaseVerified: false,
    commissionPolicyApproved: false,
    commissionRecognized: false,
    receivableRecorded: false,
    platformFundsHeld: "0",
    postingAuthorized: false,
    proposal,
  });
}

module.exports = { assessSellerCollectedCommission };
