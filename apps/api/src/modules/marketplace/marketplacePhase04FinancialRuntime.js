"use strict";

/**
 * STORVEX — Phase 04 private financial runtime.
 *
 * Internal composition only.
 * No HTTP handler.
 * No database grant.
 * No Flutterwave credentials.
 * No automatic financial activation.
 *
 * The trusted writer is a mandatory dependency.
 * It must be supplied by an independently accepted
 * server-side payment evidence implementation.
 */

const {
  createPrivateTestPaymentFinalizer
} = require("./marketplacePrivateTestPaymentFinalizer");

const {
  createRestrictedFinalizationTransactionRunner
} = require("./marketplacePrivatePgFinalizationTransaction");

const {
  createTrustedEvidencePostingIntegration
} = require("./marketplaceTrustedEvidencePostingIntegration");

const {
  createM3AtomicPaidPostingAdapter
} = require("./marketplaceM3AtomicPaidPostingAdapter");

const {
  createPhase04VerifiedEvidenceWriter
} = require("./marketplacePhase04VerifiedEvidenceWriter");

function deny(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function createPhase04FinancialRuntime({
  enabled = false,
  postingApproved = false,
  env = {},
  connect,
  expectedRole,
  loadExpected,
  verifyProvider
} = {}) {
  if (
    enabled !== true ||
    env.NODE_ENV !== "development" ||
    env.STORVEX_MARKETPLACE_FLW_SANDBOX !== "true" ||
    env.FLUTTERWAVE_LIVE_ENABLED === "true"
  ) {
    deny("SVX_PHASE04_RUNTIME_DISABLED");
  }

  if (
    typeof connect !== "function" ||
    typeof loadExpected !== "function" ||
    typeof verifyProvider !== "function"
  ) {
    deny("SVX_PHASE04_TRUSTED_DEPENDENCY_MISSING");
  }

  /*
   * Financial posting requires all of:
   *
   * - Explicit postingApproved
   * - Private runtime feature flag
   * - Accepted restricted PostgreSQL identity
   * - Trusted evidence writer
   * - Database evidence confirmation
   * - Successful BE08 posting
   *
   * No permission or feature flag is changed here.
   */

  const postVerifiedPayment =
    createM3AtomicPaidPostingAdapter({
      enabled: true
    });

  const writeVerifiedEvidence =
    createPhase04VerifiedEvidenceWriter({
      enabled: true
    });

  const postingAdapter =
    createTrustedEvidencePostingIntegration({
      enabled: true,
      writeVerifiedEvidence,
      postVerifiedPayment
    });

  const runRestrictedTransaction =
    createRestrictedFinalizationTransactionRunner({
      env,
      connect,
      expectedRole,
      postingAdapter,
      postingApproved
    });

  return createPrivateTestPaymentFinalizer({
    enabled: true,
    env,
    loadExpected,
    verifyProvider,
    runRestrictedTransaction
  });
}

module.exports = Object.freeze({
  createPhase04FinancialRuntime
});
