'use strict';
/**
 * STORVEX WEB-05 -- internal verification to private SQL accounting bridge.
 * NOT a route, not a payment processor, and NOT authorized to grant database roles.
 * Both the private custody function and poster must deny the normal application
 * runtime. Execution requires a separately accepted, least-privilege DB identity.
 * Provider evidence must be fetched through the fixed server-side transport.
 */
const crypto = require('node:crypto');
const { createWeb05TrustedProviderReviewRuntime } = require('./marketplaceWeb05TrustedProviderReviewRuntime');
const ID = /^[A-Za-z0-9_-]{1,100}$/;
const MONEY = /^(0|[1-9][0-9]*)$/;
const HASH = /^[0-9a-f]{64}$/;
const MAX = 9223372036854775807n;
const STATUS = 'AWAITING_PROVIDER_CHECK';
function deny(code) { const error = new Error(code); error.code = code; throw error; }
function validMoney(value, zero = false) {
  if (typeof value !== 'string' || !MONEY.test(value) || (!zero && value === '0') || BigInt(value) > MAX) deny('WEB05_BRIDGE_MONEY_INVALID');
  return value;
}
function validateExpected(e, kind, tenantId, recordId) {
  if (!e || typeof e !== 'object' || Array.isArray(e) || e.kind !== kind || e.tenantId !== tenantId || e.recordId !== recordId ||
    e.provider !== 'FLUTTERWAVE' || e.currency !== 'RWF' || e.status !== STATUS || !ID.test(e.transactionId || '') ||
    !/^[1-9][0-9]{0,18}$/.test(e.providerTransactionId || '') || !ID.test(e.policyId || '') ||
    e.commissionRateBps!==300 || e.policyStatus !== 'APPROVED') deny('WEB05_BRIDGE_EXPECTED_UNTRUSTED');
  validMoney(e.amount);
  if (kind === 'REFUND') {
    if (!ID.test(e.refundId || '') || e.refundId !== recordId || !/^[1-9][0-9]{0,18}$/.test(e.providerRefundId || '') ||
      typeof e.providerRefundReference !== 'string' || !/^[A-Za-z0-9_.:/-]{1,256}$/.test(e.providerRefundReference)) deny('WEB05_BRIDGE_REFUND_EXPECTED_INVALID');
  } else if (kind === 'FEE') {
    // A bearer must be independently approved by the DB, not computed from provider response.
    if (e.approvedFeeBearer !== 'SELLER') deny('WEB05_BRIDGE_SELLER_FEE_POLICY_REQUIRED');
  } else deny('WEB05_BRIDGE_KIND_DENIED');
  return e;
}
function stableExpected(e, kind) {
  const keys = ['kind', 'tenantId', 'recordId', 'provider', 'currency', 'status', 'transactionId', 'providerTransactionId', 'amount', 'policyId', 'commissionRateBps', 'policyStatus',
    ...(kind === 'REFUND' ? ['refundId', 'providerRefundId', 'providerRefundReference'] : ['approvedFeeBearer', 'reference'])];
  return JSON.stringify(keys.map(k => [k, e[k] ?? null]));
}
function custodyId(kind, tenantId, recordId) {
  return `w05_${kind === 'REFUND' ? 'rc' : 'fc'}_${crypto.createHash('sha256').update(JSON.stringify([kind, tenantId, recordId])).digest('hex').slice(0, 44)}`;
}
function verifyReview(review, expected, kind, tenantId, recordId) {
  if (!review || review.kind !== kind || review.tenantId !== tenantId || review.recordId !== recordId ||
    review.provider !== 'FLUTTERWAVE' || review.currency !== 'RWF' || review.verificationMethod !== 'PROVIDER_REQUERY' ||
    review.releaseAuthorized !== false || review.postingAuthorized !== false || !HASH.test(review.payloadSha256 || '') ||
    !HASH.test(review.reviewDigestSha256 || '') || !Number.isFinite(Date.parse(review.verifiedAt || '')) ||
    Date.parse(review.verifiedAt) > Date.now() + 300000 || Date.now() - Date.parse(review.verifiedAt) > 300000) deny('WEB05_BRIDGE_REVIEW_UNSAFE');
  if (kind === 'REFUND') {
    if (review.providerStatus !== 'SUCCEEDED' || review.providerRefundId !== expected.providerRefundId ||
      review.providerTransactionId !== expected.providerTransactionId || review.amount !== expected.amount) deny('WEB05_BRIDGE_REFUND_MISMATCH');
  } else {
    if (review.providerTransactionId !== expected.providerTransactionId || review.feeBearer !== expected.approvedFeeBearer ||
      review.feeAmount === undefined) deny('WEB05_BRIDGE_FEE_MISMATCH');
    validMoney(review.feeAmount, true);
  }
}
function createWeb05CustodyLedgerBridge({
  enabled = false, loadExpected, secretKey, fetchImpl, runRestrictedTransaction,
  allowPrivatePosting = false
} = {}) {
  if (enabled !== true || allowPrivatePosting !== true) deny('WEB05_BRIDGE_DISABLED');
  if (typeof loadExpected !== 'function' || typeof runRestrictedTransaction !== 'function') deny('WEB05_BRIDGE_DB_BOUNDARY_REQUIRED');
  const reviewRuntime = createWeb05TrustedProviderReviewRuntime({enabled:true,loadExpected,secretKey,fetchImpl});
  return Object.freeze({
    async verifyStageAndPost(kind, tenantId, recordId) {
      if (!['REFUND','FEE'].includes(kind) || !ID.test(tenantId || '') || !ID.test(recordId || '')) deny('WEB05_BRIDGE_INPUT_INVALID');
      // Load expected terms before the provider GET; untrusted request has identifiers only.
      const before = validateExpected(await loadExpected({kind,tenantId,recordId}),kind,tenantId,recordId);
      const review = await reviewRuntime.review(kind,tenantId,recordId);
      verifyReview(review,before,kind,tenantId,recordId);
      // The transaction must use one isolated, authorized restricted DB connection.
      // The SQL function GRANTs are not provided by this module.
      const result = await runRestrictedTransaction(async tx => {
        if (!tx || typeof tx.$queryRaw !== 'function') deny('WEB05_BRIDGE_TRANSACTION_REQUIRED');
        const latest = validateExpected(await loadExpected({kind,tenantId,recordId,tx}),kind,tenantId,recordId);
        if (stableExpected(before,kind) !== stableExpected(latest,kind)) deny('WEB05_BRIDGE_EXPECTED_CHANGED');
        const id = custodyId(kind,tenantId,recordId);
        const sourceId = kind === 'REFUND' ? latest.refundId : latest.transactionId;
        const providerId = kind === 'REFUND' ? review.providerRefundId : review.providerTransactionId;
        const amount = BigInt(kind === 'REFUND' ? review.amount : review.feeAmount);
        const bearer = kind === 'REFUND' ? null : latest.approvedFeeBearer;
        const verifiedAt = new Date(review.verifiedAt);
        const stage = await tx.$queryRaw`
          SELECT public."marketplaceWeb05StagePrivateCustody"(
            ${kind},${id},${tenantId},${latest.transactionId},${sourceId},
            ${providerId},${amount},${bearer},${review.payloadSha256},${verifiedAt}
          ) AS staged
        `;
        if (!Array.isArray(stage) || stage.length !== 1 || stage[0]?.staged !== id) deny('WEB05_BRIDGE_CUSTODY_REJECTED');
        const posterRecord = kind === 'REFUND' ? latest.refundId : id;
        const posted = await tx.$queryRaw`
          SELECT public."marketplaceWeb05PostPrivateAdjustment"(${kind},${tenantId},${posterRecord}) AS posted
        `;
        if (!Array.isArray(posted) || posted.length !== 1 || typeof posted[0]?.posted !== 'string' || posted[0].posted.length === 0) deny('WEB05_BRIDGE_POSTER_REJECTED');
        // No returned financial amounts, no payout authorization, no seller balance release.
        return Object.freeze({kind, tenantId, recordId, custodyPersisted:true, journalPosted:true,
          releaseAuthorized:false, payoutAuthorized:false});
      });
      if (!result || result.releaseAuthorized !== false || result.payoutAuthorized !== false) deny('WEB05_BRIDGE_RESULT_UNSAFE');
      // BA07: only after the restricted transaction has returned successfully.
      // Notification failures cannot change the committed financial result.
      if (kind === 'REFUND' && process.env.MARKETPLACE_VERIFIED_REFUND_EMAIL_ENABLED === 'true') {
        try {
          await require('../notifications/buyerVerifiedRefundNotification').enqueueCommittedRefund({result, expected:before, review});
        } catch (_) {
          console.warn('Verified refund email enqueue unavailable; operational review required');
        }
      }
      return result;
    }
  });
}
module.exports = Object.freeze({createWeb05CustodyLedgerBridge});
