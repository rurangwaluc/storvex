"use strict";

/*
 * STORVEX Marketplace commission calculations.
 *
 * Pure computation only:
 * - No commission policy is activated here.
 * - No provider calls.
 * - No database access.
 * - No seller deductions.
 * - No platform collections.
 *
 * The caller must provide the approved commission rate
 * and the explicitly determined commissionable base.
 */

const {
  requireMoneyPolicy,
  exactAmount,
} = require("./marketplaceMoney");

const BASIS_POINT_DENOMINATOR = 10000n;

function commissionError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

function requireCommissionRate(value) {
  let rate;

  if (typeof value === "number") {
    if (
      !Number.isSafeInteger(value) ||
      value < 0 ||
      value > 10000
    ) {
      throw commissionError(
        "MARKETPLACE_COMMISSION_RATE_INVALID"
      );
    }

    rate = BigInt(value);
  } else if (
    typeof value === "string" &&
    /^(0|[1-9][0-9]*)$/.test(value)
  ) {
    rate = BigInt(value);
  } else if (typeof value === "bigint") {
    rate = value;
  } else {
    throw commissionError(
      "MARKETPLACE_COMMISSION_RATE_INVALID"
    );
  }

  if (rate < 0n || rate > BASIS_POINT_DENOMINATOR) {
    throw commissionError(
      "MARKETPLACE_COMMISSION_RATE_INVALID"
    );
  }

  return rate;
}

function calculateMarketplaceCommission({
  countryCode,
  currency,
  commissionableAmount,
  rateBps,
  policyReference,
} = {}) {
  const market = requireMoneyPolicy(
    countryCode,
    currency
  );

  if (
    typeof policyReference !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9_:/.-]{0,127}$/.test(
      policyReference
    )
  ) {
    throw commissionError(
      "MARKETPLACE_COMMISSION_POLICY_REQUIRED"
    );
  }

  const base = exactAmount(commissionableAmount);
  const rate = requireCommissionRate(rateBps);

  // Half-up rounding in the currency's smallest unit.
  // Exact integer arithmetic prevents floating-point drift.
  const commission =
    (
      base * rate +
      BASIS_POINT_DENOMINATOR / 2n
    ) / BASIS_POINT_DENOMINATOR;

  const sellerAmount = base - commission;

  return Object.freeze({
    countryCode: market.countryCode,
    currency: market.currency,
    fractionDigits: market.fractionDigits,
    policyReference,
    commissionableAmount: base.toString(),
    rateBps: Number(rate),
    roundingMode: "HALF_UP",
    commissionAmount: commission.toString(),
    sellerAmount: sellerAmount.toString(),
  });
}

module.exports = {
  BASIS_POINT_DENOMINATOR,
  requireCommissionRate,
  calculateMarketplaceCommission,
};
