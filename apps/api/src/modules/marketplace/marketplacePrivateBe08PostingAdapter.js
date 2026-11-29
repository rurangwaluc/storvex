"use strict";

/**
 * STORVEX — restricted BE08 ledger adapter.
 *
 * Accepts identifiers and evidence established by the
 * private verified-payment finalizer, never a browser.
 *
 * Resolves the verified transaction from persisted
 * tenant/intent/attempt/provider evidence before posting.
 *
 * The same restricted transaction client must execute
 * both the lookup and the database posting function.
 *
 * No connection, role grant, financial activation or
 * provider network operation is created by this module.
 */

const ID = /^[A-Za-z0-9_-]{1,100}$/;
const PROVIDER_ID = /^[1-9][0-9]{0,18}$/;
const MONEY = /^(0|[1-9][0-9]*)$/;

function deny(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function validId(value) {
  return typeof value === "string" && ID.test(value);
}

function validMoney(value) {
  return typeof value === "string" &&
    MONEY.test(value) &&
    BigInt(value) <= 9223372036854775807n;
}

function createPrivateBe08PostingAdapter({
  enabled = false
} = {}) {
  if (enabled !== true) {
    deny("SVX_BE08_ADAPTER_DISABLED");
  }

  return async function postVerifiedPayment({
    client,
    request
  } = {}) {
    if (
      !client ||
      typeof client.query !== "function" ||
      !request ||
      typeof request !== "object" ||
      Array.isArray(request)
    ) {
      deny("SVX_BE08_TRUSTED_TRANSACTION_REQUIRED");
    }

    const {
      tenantId,
      intentId,
      attemptId,
      providerTransactionId,
      reference,
      amount,
      currency,
      providerFeeAmount,
      providerSettlementAmount,
      evidenceSource,
      financialReleaseAuthorized,
      payoutAuthorized
    } = request;

    if (
      !validId(tenantId) ||
      !validId(intentId) ||
      !validId(attemptId) ||
      typeof providerTransactionId !== "string" ||
      !PROVIDER_ID.test(providerTransactionId) ||
      typeof reference !== "string" ||
      !/^[A-Za-z0-9_-]{12,100}$/.test(reference) ||
      !validMoney(amount) ||
      amount === "0" ||
      !validMoney(providerFeeAmount) ||
      !validMoney(providerSettlementAmount) ||
      currency !== "RWF" ||
      evidenceSource !==
        "FLUTTERWAVE_V3_AUTHENTICATED_GET" ||
      financialReleaseAuthorized !== false ||
      payoutAuthorized !== false
    ) {
      deny("SVX_BE08_POSTING_INPUT_DENIED");
    }

    if (
      BigInt(providerFeeAmount) +
      BigInt(providerSettlementAmount) !==
      BigInt(amount)
    ) {
      deny("SVX_BE08_PROVIDER_AMOUNT_MISMATCH");
    }

    // No browser-supplied verifiedTransactionId.
    // Resolve through committed payment evidence and
    // the exact underlying intent and payment attempt.
    //
    // A role lacking these SELECT permissions fails
    // closed. This code does NOT grant them.
    const verified = await client.query(
      `SELECT v."id" AS "verifiedTransactionId"
       FROM public."MarketplaceVerifiedTransaction" v
       JOIN public."MarketplacePaymentAttempt" a
         ON a."id" = v."attemptId"
        AND a."tenantId" = v."tenantId"
        AND a."intentId" = v."intentId"
       JOIN public."MarketplacePaymentIntent" i
         ON i."id" = v."intentId"
        AND i."tenantId" = v."tenantId"
       WHERE v."tenantId" = $1::text
         AND v."intentId" = $2::text
         AND v."attemptId" = $3::text
         AND v."provider" = 'FLUTTERWAVE'
         AND v."providerTransactionId" = $4::text
         AND a."checkoutReference" = $5::text
         AND v."currency" = 'RWF'
         AND v."amount" = $6::bigint
         AND v."verifiedAt" IS NOT NULL
         AND v."commissionSnapshot" IS NOT NULL
         AND v."evidence"::jsonb->>'evidenceSource'
             = 'FLUTTERWAVE_V3_AUTHENTICATED_GET'
         AND v."evidence"::jsonb->>'providerPaymentVerified'
             = 'true'
         AND v."evidence"::jsonb->>'providerFeeVerified'
             = 'true'
         AND v."evidence"::jsonb->>'feeBearer'
             = 'SELLER'
         AND v."evidence"::jsonb->>'reference'
             = $5::text
         AND v."evidence"::jsonb->>'providerFeeAmount'
             = $7::text
         AND v."evidence"::jsonb->>'providerSettlementAmount'
             = $8::text
         AND i."status" IN ('PROCESSING','PAID')
         AND i."currency" = 'RWF'
         AND i."commissionApprovedAt" IS NOT NULL
         AND i."commissionRateBps" = 300
         AND i."commissionBaseKind" = 'ITEM_SUBTOTAL'
         AND EXISTS (
           SELECT 1
           FROM public."MarketplaceWeb05PaymentReceiptCustody" c
           WHERE c."tenantId" = v."tenantId"
             AND c."transactionId" = v."id"
             AND c."provider" = 'FLUTTERWAVE'
             AND c."providerTransactionId"
                 = v."providerTransactionId"
             AND c."verificationMethod" = 'PROVIDER_REQUERY'
             AND c."releaseAuthorized" = false
             AND c."verifiedAt" IS NOT NULL
         )
       `,
      [
        tenantId,
        intentId,
        attemptId,
        providerTransactionId,
        reference,
        amount,
        providerFeeAmount,
        providerSettlementAmount
      ]
    );

    if (
      !Array.isArray(verified?.rows) ||
      verified.rows.length !== 1 ||
      !validId(
        verified.rows[0].verifiedTransactionId
      )
    ) {
      deny("SVX_BE08_VERIFIED_CUSTODY_NOT_FOUND");
    }

    const verifiedTransactionId =
      verified.rows[0].verifiedTransactionId;

    // The additive M3 finalizer invokes the existing
    // SECURITY DEFINER poster and transitions the intent
    // to PAID in the same PostgreSQL transaction. It also
    // revalidates PAID replays without creating a second
    // ledger event. A posted ledger alone is not success.
    const result = await client.query(
      `SELECT disposition,
              ledger_event_id,
              journal_lines,
              payment_intent_status
       FROM public."marketplaceFinalizeVerifiedPaymentM3"(
         $1::text, $2::text
       )`,
      [tenantId, verifiedTransactionId]
    );

    if (
      !Array.isArray(result?.rows) ||
      result.rows.length !== 1
    ) {
      deny("SVX_BE08_POSTING_RESULT_INVALID");
    }

    const row = result.rows[0];

    if (
      !["NEW", "DUPLICATE"].includes(row.disposition) ||
      !validId(row.ledger_event_id) ||
      !Number.isInteger(row.journal_lines) ||
      row.journal_lines < 2 ||
      row.payment_intent_status !== "PAID"
    ) {
      deny("SVX_BE08_POSTING_RESULT_INVALID");
    }

    // Represents pre-existing committed evidence
    // checked by PostgreSQL, not a new provider
    // verification or evidence INSERT.
    return Object.freeze({
      disposition: row.disposition,
      ledgerEventId: row.ledger_event_id,
      journalLines: row.journal_lines,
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
  createPrivateBe08PostingAdapter
});
