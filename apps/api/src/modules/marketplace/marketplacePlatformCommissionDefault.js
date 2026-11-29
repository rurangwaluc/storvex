"use strict";
// Pure acceptance contract for a platform-owned Rwanda/RWF default.
// This does NOT approve, activate, charge, or post any financial transaction.
const ID = /^[A-Za-z0-9_-]{1,128}$/;
function deny() { const e = new Error('MARKETPLACE_PLATFORM_POLICY_NOT_AUTHORIZED'); e.code=e.message; throw e; }
function date(v) { return v instanceof Date && Number.isFinite(v.getTime()); }
function validatePlatformDefault(policy, { at, tenantId } = {}) {
  if (!ID.test(tenantId || '') || !date(at) || !policy ||
      !ID.test(policy.id || '') || policy.scope !== 'PLATFORM' ||
      policy.tenantId != null || !Number.isSafeInteger(policy.version) || policy.version < 1 ||
      policy.countryCode !== 'RW' || policy.currency !== 'RWF' ||
      policy.commissionBase !== 'ITEM_SUBTOTAL' || policy.rateBps !== 300 ||
      policy.status !== 'APPROVED' || !date(policy.approvedAt) ||
      !date(policy.effectiveFrom) || policy.approvedAt > policy.effectiveFrom ||
      policy.effectiveFrom > at || policy.cancelledAt != null ||
      !ID.test(policy.approvedByPlatformUserId || '') ||
      policy.approvalAuditVerified !== true ||
      policy.sellerBearsProviderFee !== true) deny();
  return Object.freeze({
    policyId:policy.id, scope:'PLATFORM', tenantId,
    policyVersion:policy.version, countryCode:'RW', currency:'RWF',
    commissionBase:'ITEM_SUBTOTAL', commissionRateBps:300,
    policyApproved:true, sellerBearsProviderFee:true,
    approvedAt:policy.approvedAt.toISOString(),
    effectiveFrom:policy.effectiveFrom.toISOString(),
    providerCheckoutAuthorized:false, postingAuthorized:false,
    payoutAuthorized:false, financialOperationsEnabled:false
  });
}
// Explicitly approved per-seller exceptions require separate policy semantics;
// until those exist, a tenant-specific policy is NOT silently ignored.
function selectPlatformDefault({platformPolicies, tenantPolicies, tenantId, at}={}) {
  if (!Array.isArray(platformPolicies) || platformPolicies.length > 100 ||
      !Array.isArray(tenantPolicies) || !date(at) || !ID.test(tenantId||'')) deny();
  if (tenantPolicies.some(p => p && p.tenantId === tenantId && p.status === 'APPROVED' &&
      (!date(p.effectiveFrom) || p.effectiveFrom <= at) && p.cancelledAt == null)) deny();
  const eligible=platformPolicies.filter(p=>p?.status==='APPROVED' && date(p.effectiveFrom) && p.effectiveFrom<=at && p.cancelledAt==null);
  if (!eligible.length) deny();
  eligible.sort((a,b)=>b.effectiveFrom-a.effectiveFrom || b.version-a.version);
  if (eligible.length>1 && eligible[0].effectiveFrom.getTime()===eligible[1].effectiveFrom.getTime()) deny();
  return validatePlatformDefault(eligible[0],{tenantId,at});
}
module.exports=Object.freeze({validatePlatformDefault,selectPlatformDefault});
