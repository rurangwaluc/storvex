"use strict";

// Policy-transition contract only. This module does not approve, post,
// charge, release or settle any marketplace transaction.
const RW_LAUNCH = Object.freeze({ countryCode: "RW", currency: "RWF", rateBps: 300, commissionBase: "ITEM_SUBTOTAL" });
const LEGACY_RATE_BPS = 500;
const ID = /^[A-Za-z0-9_-]{1,128}$/;
function reject() { const e = new Error("MARKETPLACE_LAUNCH_POLICY_NOT_AUTHORIZED"); e.code = e.message; throw e; }
function validatedPolicySnapshot(policy, { tenantId, at, allowHistorical = false } = {}) {
  if (!policy || !ID.test(tenantId || "") || policy.tenantId !== tenantId ||
      !ID.test(policy.id || "") || !Number.isSafeInteger(policy.version) || policy.version < 1 ||
      policy.status !== "APPROVED" || policy.countryCode !== RW_LAUNCH.countryCode ||
      policy.currency !== RW_LAUNCH.currency || policy.commissionBase !== RW_LAUNCH.commissionBase ||
      (policy.rateBps !== RW_LAUNCH.rateBps && !(allowHistorical && policy.rateBps === LEGACY_RATE_BPS)) ||
      !(at instanceof Date) || !Number.isFinite(at.getTime()) ||
      !(policy.effectiveFrom instanceof Date) || !Number.isFinite(policy.effectiveFrom.getTime()) ||
      !(policy.approvedAt instanceof Date) || !Number.isFinite(policy.approvedAt.getTime()) ||
      policy.approvedAt > policy.effectiveFrom || policy.effectiveFrom > at ||
      !ID.test(policy.approvedByPlatformUserId || "") || policy.cancelledAt != null) reject();
  return Object.freeze({
    policyId: policy.id, tenantId: policy.tenantId, version: policy.version,
    rateBps: policy.rateBps, commissionBase: RW_LAUNCH.commissionBase,
    currency: RW_LAUNCH.currency, countryCode: RW_LAUNCH.countryCode,
    effectiveFrom: policy.effectiveFrom.toISOString(),
    approvedAt: policy.approvedAt.toISOString(),
    financialOperationsEnabled: false, postingAuthorized: false,
  });
}
function selectEffectivePolicy(policies, {tenantId, at, allowHistorical = false} = {}) {
  if (!Array.isArray(policies) || !policies.length || policies.length > 100 ||
      !(at instanceof Date) || !Number.isFinite(at.getTime())) reject();
  const eligible = policies.filter(p => p?.status === 'APPROVED' &&
    p.effectiveFrom instanceof Date && p.effectiveFrom <= at && p.tenantId === tenantId);
  if (!eligible.length) reject();
  eligible.sort((a,b) => b.effectiveFrom - a.effectiveFrom || b.version - a.version);
  if (eligible.length > 1 && eligible[0].effectiveFrom.getTime() === eligible[1].effectiveFrom.getTime()) reject();
  return validatedPolicySnapshot(eligible[0], {tenantId, at, allowHistorical});
}
module.exports = Object.freeze({ RW_LAUNCH, LEGACY_RATE_BPS, validatedPolicySnapshot, selectEffectivePolicy });
