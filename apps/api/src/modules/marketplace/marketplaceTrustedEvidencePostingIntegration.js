"use strict";

/**
 * STORVEX — Phase 04 private integration boundary.
 *
 * This is not an HTTP handler or an evidence writer.
 *
 * A separately audited writer must create the verified
 * transaction and receipt custody using the supplied
 * transaction client. No browser-provided financial
 * evidence is acceptable.
 *
 * The existing BE08 adapter runs afterward, using
 * exactly that same PostgreSQL transaction client.
 *
 * No provider transport, role grants or payouts.
 */

const {
  createPrivateBe08PostingAdapter
} = require("./marketplacePrivateBe08PostingAdapter");

const ID = /^[A-Za-z0-9_-]{1,100}$/;

function deny(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function createTrustedEvidencePostingIntegration({
  enabled = false,
  writeVerifiedEvidence,
  postVerifiedPayment
} = {}) {
  if (enabled !== true) {
    deny("SVX_TRUSTED_INTEGRATION_DISABLED");
  }

  if (typeof writeVerifiedEvidence !== "function") {
    deny("SVX_TRUSTED_EVIDENCE_WRITER_REQUIRED");
  }

  if (
    postVerifiedPayment !== undefined &&
    typeof postVerifiedPayment !== "function"
  ) {
    deny("SVX_POSTING_ADAPTER_INVALID");
  }

  const post = postVerifiedPayment ||
    createPrivateBe08PostingAdapter({ enabled: true });

  return async function integrate({ client, request } = {}) {
    if (
      !client ||
      typeof client.query !== "function" ||
      !request ||
      typeof request !== "object" ||
      Array.isArray(request) ||
      typeof request.tenantId !== "string" ||
      !ID.test(request.tenantId) ||
      typeof request.intentId !== "string" ||
      !ID.test(request.intentId) ||
      typeof request.attemptId !== "string" ||
      !ID.test(request.attemptId) ||
      request.commissionRateBps !== 300 ||
      request.currency !== "RWF" ||
      request.evidenceSource !==
        "FLUTTERWAVE_V3_AUTHENTICATED_GET" ||
      request.financialReleaseAuthorized !== false ||
      request.payoutAuthorized !== false
    ) {
      deny("SVX_TRUSTED_INTEGRATION_INPUT_DENIED");
    }

    /*
     * Only the server-side authenticated evidence
     * writer may be supplied here.
     *
     * It must persist verified payment evidence and
     * receipt custody on this exact client.
     *
     * This callback must not create its own connection,
     * commit, or accept evidence from an HTTP request.
     */
    const evidence = await writeVerifiedEvidence({
      client,
      request: Object.freeze({ ...request })
    });

    if (
      !evidence ||
      evidence.persisted !== true ||
      evidence.custodyPersisted !== true ||
      evidence.providerAuthenticated !== true ||
      evidence.commissionRateBps !== 300 ||
      evidence.tenantId !== request.tenantId ||
      evidence.intentId !== request.intentId ||
      evidence.attemptId !== request.attemptId ||
      evidence.providerTransactionId !==
        request.providerTransactionId ||
      evidence.financialReleaseAuthorized !== false ||
      evidence.payoutAuthorized !== false
    ) {
      deny("SVX_TRUSTED_EVIDENCE_NOT_ESTABLISHED");
    }

    /*
     * Re-read independently persisted evidence on
     * the SAME transaction client before BE08.
     * A callback's success flag is insufficient.
     */
    const persisted = await client.query(
      `SELECT v."id"
       FROM public."MarketplaceVerifiedTransaction" v
       JOIN public."MarketplaceWeb05PaymentReceiptCustody" c
         ON c."tenantId" = v."tenantId"
        AND c."transactionId" = v."id"
        AND c."providerTransactionId" =
            v."providerTransactionId"
       WHERE v."tenantId" = $1::text
         AND v."intentId" = $2::text
         AND v."attemptId" = $3::text
         AND v."providerTransactionId" = $4::text
         AND v."provider" = 'FLUTTERWAVE'
         AND v."currency" = 'RWF'
         AND v."verifiedAt" IS NOT NULL
         AND v."evidence"::jsonb->>'evidenceSource'
             = 'FLUTTERWAVE_V3_AUTHENTICATED_GET'
         AND v."evidence"::jsonb->>'providerPaymentVerified'
             = 'true'
         AND v."evidence"::jsonb->>'providerFeeVerified'
             = 'true'
         AND c."verificationMethod" = 'PROVIDER_REQUERY'
         AND c."releaseAuthorized" = false
         AND c."payloadSha256" ~ '^[0-9a-f]{64}$'
       `,
      [
        request.tenantId,
        request.intentId,
        request.attemptId,
        request.providerTransactionId
      ]
    );

    if (
      !Array.isArray(persisted?.rows) ||
      persisted.rows.length !== 1 ||
      typeof persisted.rows[0].id !== "string"
    ) {
      deny("SVX_DATABASE_EVIDENCE_NOT_PERSISTED");
    }

    const result = await post({ client, request });

    if (
      !result ||
      !["NEW", "DUPLICATE"].includes(result.disposition) ||
      result.ledgerPosted !== true ||
      result.journalBalanced !== true ||
      result.evidencePersisted !== true ||
      result.paymentIntentStatus !== "PAID" ||
      result.financialReleaseAuthorized !== false ||
      result.payoutAuthorized !== false ||
      typeof result.ledgerEventId !== "string" ||
      !ID.test(result.ledgerEventId)
    ) {
      deny("SVX_TRUSTED_LEDGER_POSTING_DENIED");
    }

    return Object.freeze({
      disposition: result.disposition,
      ledgerEventId: result.ledgerEventId,
      evidencePersisted: true,
      ledgerPosted: true,
      journalBalanced: true,
      paymentIntentStatus: "PAID",
      financialReleaseAuthorized: false,
      payoutAuthorized: false
    });
  };
}

module.exports = Object.freeze({
  createTrustedEvidencePostingIntegration
});
