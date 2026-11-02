"use strict";

/*
 * Read-only Marketplace commission-policy resolution.
 * The caller must supply a trusted transaction and an
 * authoritative effective timestamp.
 *
 * This module does not authenticate actors, approve policy,
 * recognize revenue, or authorize financial posting.
 */

const ID = /^[A-Za-z0-9_-]{1,128}$/;

function validId(value) {
  return typeof value === "string" && ID.test(value);
}

function fail(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function validDate(value) {
  return value instanceof Date &&
    Number.isFinite(value.getTime());
}

async function resolveMarketplaceCommissionPolicy({
  tx,
  tenantId,
  effectiveAt,
} = {}) {
  if (
    typeof tx?.marketplaceCommissionPolicy?.findMany !==
    "function"
  ) {
    fail("MARKETPLACE_COMMISSION_POLICY_TRANSACTION_REQUIRED");
  }

  if (!validId(tenantId)) {
    fail("MARKETPLACE_COMMISSION_POLICY_TENANT_INVALID");
  }

  if (!validDate(effectiveAt)) {
    fail("MARKETPLACE_COMMISSION_POLICY_TIME_INVALID");
  }

  let policies;

  try {
    policies = await tx.marketplaceCommissionPolicy.findMany({
      where: {
        tenantId,
        status: "APPROVED",
        countryCode: "RW",
        currency: "RWF",
        commissionBase: "ITEM_SUBTOTAL",
        effectiveFrom: { lte: effectiveAt },
      },
      orderBy: [
        { effectiveFrom: "desc" },
        { version: "desc" },
      ],
      take: 2,
      select: {
        id: true,
        tenantId: true,
        version: true,
        status: true,
        countryCode: true,
        currency: true,
        commissionBase: true,
        rateBps: true,
        effectiveFrom: true,
        approvedAt: true,
        approvedByPlatformUserId: true,
      },
    });
  } catch {
    fail("MARKETPLACE_COMMISSION_POLICY_READ_FAILED");
  }

  if (!Array.isArray(policies) || policies.length === 0) {
    fail("MARKETPLACE_COMMISSION_POLICY_NOT_APPROVED");
  }

  const policy = policies[0];

  if (
    !policy ||
    !validId(policy.id) ||
    policy.tenantId !== tenantId ||
    !Number.isSafeInteger(policy.version) ||
    policy.version < 1 ||
    policy.status !== "APPROVED" ||
    policy.countryCode !== "RW" ||
    policy.currency !== "RWF" ||
    policy.commissionBase !== "ITEM_SUBTOTAL" ||
    !Number.isSafeInteger(policy.rateBps) ||
    policy.rateBps < 0 ||
    policy.rateBps > 10000 ||
    !validDate(policy.approvedAt) ||
    !validDate(policy.effectiveFrom) ||
    policy.approvedAt.getTime() >
      policy.effectiveFrom.getTime() ||
    policy.effectiveFrom.getTime() >
      effectiveAt.getTime() ||
    !validId(policy.approvedByPlatformUserId)
  ) {
    fail("MARKETPLACE_COMMISSION_POLICY_RECORD_INVALID");
  }

  if (policies.length > 1) {
    const next = policies[1];

    if (
      !next ||
      !validDate(next.effectiveFrom) ||
      next.effectiveFrom.getTime() ===
        policy.effectiveFrom.getTime()
    ) {
      fail("MARKETPLACE_COMMISSION_POLICY_EFFECTIVE_DATE_CONFLICT");
    }
  }

  return Object.freeze({
    policyId: policy.id,
    tenantId: policy.tenantId,
    version: policy.version,
    countryCode: policy.countryCode,
    currency: policy.currency,
    commissionBase: policy.commissionBase,
    rateBps: policy.rateBps,
    effectiveFrom: policy.effectiveFrom.toISOString(),
    approvedAt: policy.approvedAt.toISOString(),
    policyApproved: true,
    postingAuthorized: false,
  });
}

module.exports = Object.freeze({
  resolveMarketplaceCommissionPolicy,
});
