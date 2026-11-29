'use strict';
/**
 * Operator-initiated Flutterwave TEST recovery of a committed, reserved order.
 * This is NOT an HTTP handler, webhook replacement, financial post, or payout.
 * The read-side must derive all expected facts from restricted PostgreSQL.
 */
const { readVerifiedTestCharge } = require('./marketplaceBuyerFlutterwaveTestVerifiedRead');
const REF = /^[A-Za-z0-9_-]{12,100}$/;
const PROVIDER_ID = /^[1-9][0-9]{0,18}$/;
const ID = /^[A-Za-z0-9_-]{1,100}$/;
const MAX = 9223372036854775807n;
function deny(code) { throw Object.assign(new Error(code), { code }); }
function allowed(env) {
  return env.NODE_ENV === 'development' &&
    env.STORVEX_MARKETPLACE_FLW_SANDBOX === 'true' &&
    env.FLUTTERWAVE_LIVE_ENABLED === 'false' &&
    env.STORVEX_M3_MISSED_WEBHOOK_RECOVERY_ENABLED === 'true' &&
    env.STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED !== 'true' &&
    env.STORVEX_M3_FINANCIAL_RECOVERY_ENABLED !== 'true';
}
function expectedFromCommitted(row, reference, transactionId) {
  if (!row || row.reference !== reference ||
      !ID.test(row.tenantId || '') || !ID.test(row.attemptId || '') ||
      row.provider !== 'FLUTTERWAVE' || row.currency !== 'RWF' ||
      row.countryCode !== 'RW' || row.attemptStatus !== 'PENDING' ||
      row.intentStatus !== 'PROCESSING' || row.orderStatus !== 'CONFIRMED' ||
      row.stockReserved !== true || row.policyApproved !== true ||
      row.commissionRateBps !== 300 || row.commissionBaseKind !== 'ITEM_SUBTOTAL' ||
      typeof row.amount !== 'string' || !/^[1-9][0-9]*$/.test(row.amount) ||
      BigInt(row.amount) > MAX ||
      (row.existingProviderTransactionId !== null &&
       row.existingProviderTransactionId !== transactionId)) {
    deny('SVX_M3_RECOVERY_COMMITTED_ORDER_DENIED');
  }
  return Object.freeze({
    source: 'RESTRICTED_POSTGRES_COMMITTED_CUSTODY',
    provider: 'FLUTTERWAVE', reference, transactionId,
    countryCode: 'RW', currency: 'RWF', amount: row.amount,
    intentStatus: row.intentStatus, attemptStatus: row.attemptStatus,
    stockReserved: true, policyApproved: true,
    providerFeeVerified: false, postingAuthorized: false,
    payoutAuthorized: false
  });
}
function createM3MissedWebhookRecovery({env = {}, loadCommitted, bindCommitted,
  enqueue, fetchImpl = globalThis.fetch} = {}) {
  if (!allowed(env)) deny('SVX_M3_RECOVERY_DISABLED');
  if (typeof loadCommitted !== 'function' || typeof bindCommitted !== 'function' ||
      typeof enqueue !== 'function' || typeof fetchImpl !== 'function')
    deny('SVX_M3_RECOVERY_TRUSTED_DEPENDENCIES_REQUIRED');
  return Object.freeze({
    async recover({reference, transactionId} = {}) {
      if (!REF.test(reference || '') || !PROVIDER_ID.test(String(transactionId || '')))
        deny('SVX_M3_RECOVERY_INVALID_IDENTITY');
      const id = String(transactionId);
      // The DB read precedes any provider request or binding.
      const committed = await loadCommitted(reference);
      const expected = expectedFromCommitted(committed, reference, id);
      const verified = await readVerifiedTestCharge({expected, env, fetchImpl});
      if (verified.providerPaymentVerified !== true || verified.providerFeeVerified !== true ||
          verified.feeReconciliationRequired !== false ||
          verified.financialPostingAuthorized !== false ||
          verified.payoutAuthorized !== false || verified.ledgerPosted !== false ||
          verified.reference !== reference || verified.providerTransactionId !== id)
        deny('SVX_M3_RECOVERY_FEE_NOT_RECONCILED');
      // Use the existing restricted SQL binder, not an application SQL UPDATE.
      const bound = await bindCommitted(reference, Number(id));
      if (!Number.isSafeInteger(Number(id)) || Number(id) <= 0 ||
          !bound || bound.source !== 'RESTRICTED_POSTGRES_COMMITTED_ATTEMPT' ||
          bound.reference !== reference || bound.providerTransactionId !== id ||
          bound.tenantId !== committed.tenantId || bound.recordId !== committed.attemptId ||
          bound.tenantOwned !== true || bound.stockReserved !== true ||
          bound.financialOperationsEnabled !== false || bound.payoutAuthorized !== false)
        deny('SVX_M3_RECOVERY_BINDING_DENIED');
      const ack = await enqueue({kind:'PAYMENT', tenantId:bound.tenantId,
        recordId:bound.recordId, reference, transactionId:Number(id)});
      if (!ack || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(ack.jobId || '') ||
          !['PENDING','LEASED','DONE','EXHAUSTED'].includes(ack.state) ||
          ack.financialReleaseAuthorized !== false)
        deny('SVX_M3_RECOVERY_QUEUE_NOT_COMMITTED');
      return Object.freeze({state:'QUEUED', jobId:ack.jobId,
        providerFeeAmount:verified.providerFeeAmount,
        providerSettlementAmount:verified.providerSettlementAmount,
        providerPayloadSha256:verified.providerPayloadSha256,
        paymentVerifiedByProvider:true, financialPostingAuthorized:false,
        ledgerPosted:false, payoutAuthorized:false});
    }
  });
}
module.exports = Object.freeze({createM3MissedWebhookRecovery});
