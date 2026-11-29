'use strict';
/** Server-only review boundary. Review output is NOT custody, posting or financial-release authorization. */
const { verifyWeb05RefundOrFee } = require('./marketplaceWeb05RefundFeeProviderReview');
const { createWeb05FlutterwaveTransport } = require('./marketplaceWeb05FlutterwaveTransport');
const ID = /^[A-Za-z0-9_-]{1,100}$/;
function fail(code) { const e = new Error(code); e.code = code; throw e; }
function createWeb05TrustedProviderReviewRuntime({ enabled = false, loadExpected, secretKey, fetchImpl } = {}) {
  if (enabled !== true) fail('WEB05_REVIEW_DISABLED');
  if (typeof loadExpected !== 'function') fail('WEB05_DB_LOADER_REQUIRED');
  if (typeof secretKey !== 'string' || !/^FLWSECK_[A-Za-z0-9_-]{12,}$/.test(secretKey)) fail('WEB05_SECRET_REQUIRED');
  const transport = createWeb05FlutterwaveTransport({ fetchImpl });
  return Object.freeze({
    async review(kind, tenantId, recordId) {
      if (!['REFUND','FEE'].includes(kind) || !ID.test(tenantId || '') || !ID.test(recordId || '')) fail('WEB05_REVIEW_INPUT_INVALID');
      const result = await verifyWeb05RefundOrFee({ enabled: true, kind, tenantId, recordId, loadExpected, secretKey, transport });
      if (result.releaseAuthorized !== false || result.postingAuthorized !== false || result.verificationMethod !== 'PROVIDER_REQUERY') fail('WEB05_UNSAFE_REVIEW');
      return result;
    }
  });
}
module.exports = Object.freeze({ createWeb05TrustedProviderReviewRuntime });
