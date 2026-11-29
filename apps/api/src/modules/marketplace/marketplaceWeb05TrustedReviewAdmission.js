"use strict";
/**
 * Internal-only provider review admission boundary. This is NOT a custody writer.
 * No API, no SQL grant, no provider secret, no payment, no financial release.
 * The private custody SQL function remains unreachable until independently
 * accepted DB authorization and transactional integration are installed.
 */
const { createWeb05TrustedProviderReviewRuntime } = require('./marketplaceWeb05TrustedProviderReviewRuntime');
const ID = /^[A-Za-z0-9_-]{1,100}$/;
const HEX = /^[a-f0-9]{64}$/;
const MONEY = /^(0|[1-9][0-9]*)$/;
const MAX = 9223372036854775807n;
const TYPES = new Set(['REFUND', 'FEE']);
function fail(code) { const error = new Error(code); error.code = code; throw error; }
function exactAmount(v, zeroAllowed) {
  if (typeof v !== 'string' || !MONEY.test(v) || (!zeroAllowed && v === '0') || BigInt(v) > MAX) fail('WEB05_ADMISSION_MONEY_INVALID');
  return v;
}
function createWeb05TrustedReviewAdmission({
  enabled = false, loadExpected, secretKey, fetchImpl, observeReview
} = {}) {
  if (enabled !== true) fail('WEB05_ADMISSION_DISABLED');
  if (typeof observeReview !== 'function') fail('WEB05_ADMISSION_OBSERVER_REQUIRED');
  const runtime = createWeb05TrustedProviderReviewRuntime({enabled:true, loadExpected, secretKey, fetchImpl});
  return Object.freeze({
    async reviewForFutureCustody(kind, tenantId, recordId) {
      if (!TYPES.has(kind) || !ID.test(tenantId || '') || !ID.test(recordId || '')) fail('WEB05_ADMISSION_INPUT_INVALID');
      const review = await runtime.review(kind, tenantId, recordId);
      if (!review || review.kind !== kind || review.tenantId !== tenantId || review.recordId !== recordId ||
          review.provider !== 'FLUTTERWAVE' || review.currency !== 'RWF' ||
          review.verificationMethod !== 'PROVIDER_REQUERY' || review.releaseAuthorized !== false ||
          review.postingAuthorized !== false || !HEX.test(review.payloadSha256 || '') ||
          !HEX.test(review.reviewDigestSha256 || '') || !Number.isFinite(Date.parse(review.verifiedAt || '')) ||
          Date.parse(review.verifiedAt) > Date.now() + 300000) fail('WEB05_ADMISSION_UNSAFE_REVIEW');
      if (kind === 'REFUND') {
        exactAmount(review.amount, false);
        if (!/^[1-9][0-9]{0,18}$/.test(review.providerRefundId || '') || review.providerStatus !== 'SUCCEEDED') fail('WEB05_ADMISSION_REFUND_INVALID');
      } else {
        exactAmount(review.feeAmount, true);
        if (!/^[1-9][0-9]{0,18}$/.test(review.providerTransactionId || '') ||
            !['SELLER','PLATFORM'].includes(review.feeBearer)) fail('WEB05_ADMISSION_FEE_INVALID');
      }
      // Observation is only for a secure audit boundary, never an authorization
      // or a custody insert. No token, provider raw payload, or SQL passed here.
      await observeReview(Object.freeze({kind, tenantId, recordId, payloadSha256:review.payloadSha256,
        reviewDigestSha256:review.reviewDigestSha256, verificationMethod:'PROVIDER_REQUERY',
        releaseAuthorized:false, postingAuthorized:false}));
      return Object.freeze({kind,tenantId,recordId,reviewed:true,
        custodyPersisted:false, ledgerPosted:false, releaseAuthorized:false, postingAuthorized:false});
    }
  });
}
module.exports = Object.freeze({createWeb05TrustedReviewAdmission});
