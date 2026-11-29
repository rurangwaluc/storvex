"use strict";

const {
  exactAmount,
  requireMoneyPolicy,
} = require("./marketplaceMoney");

const {
  calculateMarketplaceCommission,
} = require("./marketplaceCommission");

const COLLECTION_MODES = Object.freeze({
  SELLER: "SELLER_COLLECTED",
  PLATFORM: "PLATFORM_COLLECTED",
});

function allocationError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

function allocateMarketplacePayment({
  countryCode,
  currency,
  collectionMode,
  grossAmount,
  commissionableAmount,
  rateBps,
  policyReference,
  providerFee,
} = {}) {
  const market = requireMoneyPolicy(countryCode, currency);

  if (!Object.values(COLLECTION_MODES).includes(collectionMode)) {
    throw allocationError("MARKETPLACE_COLLECTION_MODE_INVALID");
  }

  // All monetary inputs must be explicit.
  const gross = exactAmount(grossAmount, { allowZero: false });
  const base = exactAmount(commissionableAmount);
  const fee = exactAmount(providerFee);

  if (base > gross) {
    throw allocationError("MARKETPLACE_COMMISSION_BASE_EXCEEDS_GROSS");
  }

  if (collectionMode === COLLECTION_MODES.SELLER && fee !== 0n) {
    throw allocationError("MARKETPLACE_SELLER_PROVIDER_FEE_UNSUPPORTED");
  }

  const commission = calculateMarketplaceCommission({
    countryCode,
    currency,
    commissionableAmount: base,
    rateBps,
    policyReference,
  });

  const platformCommission = BigInt(commission.commissionAmount);

  if (platformCommission + fee > gross) {
    throw allocationError("MARKETPLACE_ALLOCATION_EXCEEDS_GROSS");
  }

  const sellerProceeds = gross - platformCommission - fee;

  // Seller-collected money was never held by STORVEX.
  // The commission is a potential receivable, not revenue
  // already collected. Posting requires separate approval.
  const sellerCollected =
    collectionMode === COLLECTION_MODES.SELLER;

  const result = {
    countryCode: market.countryCode,
    currency: market.currency,
    collectionMode,
    policyReference: commission.policyReference,
    rateBps: commission.rateBps,
    roundingMode: commission.roundingMode,
    grossAmount: gross.toString(),
    commissionableAmount: base.toString(),
    commissionAmount: platformCommission.toString(),
    providerFee: fee.toString(),
    sellerProceeds: sellerProceeds.toString(),
    fundsHeldByPlatform: sellerCollected ? "0" : gross.toString(),
    platformCommissionReceivable: sellerCollected
      ? platformCommission.toString()
      : "0",
    platformCommissionAllocation: sellerCollected
      ? "0"
      : platformCommission.toString(),
    sellerPayableAllocation: sellerCollected
      ? "0"
      : sellerProceeds.toString(),
    providerFeeAllocation: sellerCollected
      ? "0"
      : fee.toString(),
  };

  return Object.freeze(result);
}

module.exports = {
  COLLECTION_MODES,
  allocateMarketplacePayment,
};
