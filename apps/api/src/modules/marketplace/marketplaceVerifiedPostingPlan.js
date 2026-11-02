"use strict";
/* BE-08: immutable, NON-POSTING plan from trusted independently verified payment evidence.
 * This module cannot grant posting authority, perform provider calls, or write to DB.
 */
const { buildPlatformCollectedAccountingPreview } = require("./marketplaceLedgerAccounting");
const { exactAmount } = require("./marketplaceMoney");
function deny(code) { const e = new Error(code); e.code = code; throw e; }
const identity = (v) => typeof v === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(v);
function requireVerifiedPaymentPlan({expected, provider, quarantine, policy} = {}) {
  if (!expected || !provider || !quarantine || !policy) deny("BE08_EVIDENCE_REQUIRED");
  if (!identity(expected.tenantId) || !identity(expected.reference) ||
      !identity(expected.providerTransactionId) || expected.provider !== "FLUTTERWAVE" ||
      expected.collectionMode !== "PLATFORM_COLLECTED" ||
      expected.countryCode !== "RW" || expected.currency !== "RWF" ||
      expected.financialOperationsEnabled !== false ||
      expected.intentStatus !== "PENDING" ||
      quarantine.status !== "QUARANTINED" || !["NEW", "DUPLICATE"].includes(quarantine.disposition) ||
      quarantine.credited !== false || quarantine.posted !== false || quarantine.settled !== false ||
      provider.independentlyVerified !== true || provider.status !== "successful" ||
      provider.id !== expected.providerTransactionId || provider.tx_ref !== expected.reference ||
      provider.currency !== expected.currency ||
      policy.approved !== true || policy.tenantId !== expected.tenantId ||
      policy.currency !== expected.currency || policy.countryCode !== expected.countryCode ||
      !identity(policy.policyReference)) deny("BE08_UNTRUSTED_EVIDENCE");
  const gross = exactAmount(expected.amount, {allowZero:false});
  if (exactAmount(provider.amount, {allowZero:false}) !== gross) deny("BE08_AMOUNT_MISMATCH");
  const preview = buildPlatformCollectedAccountingPreview({
    countryCode:expected.countryCode, currency:expected.currency,
    collectionMode:expected.collectionMode, grossAmount:gross.toString(),
    commissionableAmount:policy.commissionableAmount, rateBps:policy.rateBps,
    policyReference:policy.policyReference, providerFee:policy.providerFee,
    eventReference:expected.reference,
  });
  if (preview.journal.totalDebits !== gross.toString() ||
      preview.journal.totalCredits !== gross.toString() ||
      preview.allocation.grossAmount !== gross.toString()) deny("BE08_JOURNAL_MISMATCH");
  return Object.freeze({
    planOnly:true, postingAuthorized:false, financialOperationsEnabled:false,
    tenantId:expected.tenantId, providerTransactionId:expected.providerTransactionId,
    reference:expected.reference, countryCode:expected.countryCode,currency:expected.currency,
    allocation:preview.allocation, journal:preview.journal,
  });
}
module.exports=Object.freeze({requireVerifiedPaymentPlan});
