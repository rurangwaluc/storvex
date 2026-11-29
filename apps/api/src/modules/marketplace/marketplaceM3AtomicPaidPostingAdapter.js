"use strict";

const ID = /^[A-Za-z0-9_-]{1,100}$/;
const TX = /^[1-9][0-9]{0,18}$/;
const AMT = /^(0|[1-9][0-9]*)$/;

function deny(code) {
  throw Object.assign(new Error(code), { code });
}

function validAmount(value) {
  return (
    typeof value === "string" &&
    AMT.test(value) &&
    BigInt(value) <= 9223372036854775807n
  );
}

function createM3AtomicPaidPostingAdapter({ enabled = false } = {}) {
  if (enabled !== true) {
    deny("SVX_M3_ATOMIC_ADAPTER_DISABLED");
  }

  return async function post({ client, request } = {}) {
    if (
      typeof client?.query !== "function" ||
      !request ||
      typeof request !== "object" ||
      Array.isArray(request) ||
      !ID.test(request.tenantId || "") ||
      !ID.test(request.intentId || "") ||
      !ID.test(request.attemptId || "") ||
      !TX.test(request.providerTransactionId || "") ||
      !/^[A-Za-z0-9_-]{12,100}$/.test(request.reference || "") ||
      !validAmount(request.amount) ||
      request.amount === "0" ||
      !validAmount(request.providerFeeAmount) ||
      !validAmount(request.providerSettlementAmount) ||
      BigInt(request.providerFeeAmount) +
        BigInt(request.providerSettlementAmount) !==
        BigInt(request.amount) ||
      request.currency !== "RWF" ||
      request.evidenceSource !==
        "FLUTTERWAVE_V3_AUTHENTICATED_GET" ||
      request.commissionRateBps !== 300 ||
      request.financialReleaseAuthorized !== false ||
      request.payoutAuthorized !== false
    ) {
      deny("SVX_M3_ATOMIC_TRUSTED_INPUT_REQUIRED");
    }

    const verified = await client.query(
      `SELECT v."id" AS verified_id
       FROM public."MarketplaceVerifiedTransaction" v
       JOIN public."MarketplacePaymentAttempt" a
         ON a."id" = v."attemptId"
        AND a."tenantId" = v."tenantId"
        AND a."intentId" = v."intentId"
       JOIN public."MarketplacePaymentIntent" i
         ON i."id" = v."intentId"
        AND i."tenantId" = v."tenantId"
       JOIN public."MarketplaceWeb05PaymentReceiptCustody" c
         ON c."tenantId" = v."tenantId"
        AND c."transactionId" = v."id"
        AND c."providerTransactionId" = v."providerTransactionId"
       WHERE v."tenantId" = $1::text
         AND v."intentId" = $2::text
         AND v."attemptId" = $3::text
         AND v."provider" = 'FLUTTERWAVE'
         AND v."providerTransactionId" = $4::text
         AND a."checkoutReference" = $5::text
         AND v."amount" = $6::bigint
         AND v."currency" = 'RWF'
         AND v."evidence"::jsonb->>'providerPaymentVerified' = 'true'
         AND v."evidence"::jsonb->>'providerFeeVerified' = 'true'
         AND v."evidence"::jsonb->>'evidenceSource' =
             'FLUTTERWAVE_V3_AUTHENTICATED_GET'
         AND v."evidence"::jsonb->>'feeBearer' = 'SELLER'
         AND v."evidence"::jsonb->>'reference' = $5::text
         AND v."evidence"::jsonb->>'providerFeeAmount' = $7::text
         AND v."evidence"::jsonb->>'providerSettlementAmount' = $8::text
         AND i."status" IN ('PROCESSING', 'PAID')
         AND i."commissionRateBps" = 300
         AND i."commissionBaseKind" = 'ITEM_SUBTOTAL'
         AND i."commissionApprovedAt" IS NOT NULL
         AND c."verificationMethod" = 'PROVIDER_REQUERY'
         AND c."releaseAuthorized" = false
         AND c."verifiedAt" IS NOT NULL
         AND c."payloadSha256" ~ '^[0-9a-f]{64}$'`,
      [
        request.tenantId,
        request.intentId,
        request.attemptId,
        request.providerTransactionId,
        request.reference,
        request.amount,
        request.providerFeeAmount,
        request.providerSettlementAmount
      ]
    );

    if (
      !Array.isArray(verified?.rows) ||
      verified.rows.length !== 1 ||
      !ID.test(verified.rows[0]?.verified_id || "")
    ) {
      deny("SVX_M3_ATOMIC_VERIFIED_EVIDENCE_MISSING");
    }

    const posted = await client.query(
      `SELECT disposition, ledger_event_id, journal_lines,
              payment_intent_status
       FROM public."marketplaceFinalizeVerifiedPaymentM3"(
         $1::text, $2::text
       )`,
      [request.tenantId, verified.rows[0].verified_id]
    );

    const result =
      posted?.rows?.length === 1 ? posted.rows[0] : null;

    if (
      !result ||
      !["NEW", "DUPLICATE"].includes(result.disposition) ||
      !ID.test(result.ledger_event_id || "") ||
      !Number.isInteger(result.journal_lines) ||
      result.journal_lines < 2 ||
      result.payment_intent_status !== "PAID"
    ) {
      deny("SVX_M3_ATOMIC_PAID_NOT_CONFIRMED");
    }

    return Object.freeze({
      disposition: result.disposition,
      ledgerEventId: result.ledger_event_id,
      journalLines: result.journal_lines,
      paymentIntentStatus: "PAID",
      evidencePersisted: true,
      ledgerPosted: true,
      journalBalanced: true,
      financialReleaseAuthorized: false,
      payoutAuthorized: false
    });
  };
}

module.exports = Object.freeze({
  createM3AtomicPaidPostingAdapter
});
