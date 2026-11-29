"use strict";

const {
  allocateMarketplacePayment,
  COLLECTION_MODES,
} = require("./marketplaceAllocation");

/*
 * Produces a review-only accounting proposal.
 *
 * No DB writes, event posting, seller debt, revenue recognition,
 * payment collection, or inferred commission policy.
 *
 * An approved policy and authoritative order completion
 * must be verified by a separate posting workflow.
 */

function requireIdentifier(value, code) {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9_:/.-]{0,127}$/.test(value)
  ) {
    throw new Error(code);
  }

  return value;
}

function prepareSellerCommissionProposal({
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
  const seller = requireIdentifier(
    tenantId,
    "MARKETPLACE_COMMISSION_TENANT_INVALID"
  );

  const request = requireIdentifier(
    requestId,
    "MARKETPLACE_COMMISSION_REQUEST_INVALID"
  );

  const reference = requireIdentifier(
    eventReference,
    "MARKETPLACE_COMMISSION_EVENT_REFERENCE_INVALID"
  );

  const allocation = allocateMarketplacePayment({
    countryCode,
    currency,
    collectionMode: COLLECTION_MODES.SELLER,
    grossAmount,
    commissionableAmount,
    rateBps,
    policyReference,
    providerFee: "0",
  });

  return Object.freeze({
    proposalOnly: true,
    tenantId: seller,
    requestId: request,
    eventReference: reference,
    countryCode: allocation.countryCode,
    currency: allocation.currency,
    collectionMode: allocation.collectionMode,
    policyReference: allocation.policyReference,
    rateBps: allocation.rateBps,
    grossAmount: allocation.grossAmount,
    commissionableAmount: allocation.commissionableAmount,
    commissionAmount: allocation.commissionAmount,
    sellerProceeds: allocation.sellerProceeds,
    platformFundsHeld: "0",
    commissionRecognized: false,
    receivableRecorded: false,
    postingAuthorized: false,
  });
}

module.exports = {
  prepareSellerCommissionProposal,
};
