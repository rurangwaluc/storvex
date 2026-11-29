"use strict";

/**
 * STORVEX — Phase 04 PostgreSQL verified-payment writer.
 *
 * Internal trusted finalizer dependency only.
 * No HTTP handler, provider transport, connection creation,
 * transaction COMMIT, database grants or payout authority.
 *
 * The caller must have independently authenticated a
 * Flutterwave GET response. This writer cannot authenticate
 * that response itself.
 */

const ID = /^[A-Za-z0-9_-]{1,100}$/;
const MONEY = /^(0|[1-9][0-9]*)$/;
const HASH = /^[0-9a-f]{64}$/;
const PROVIDER_ID = /^[1-9][0-9]{0,18}$/;
const MAX = 9223372036854775807n;

function deny(code) {
  throw Object.assign(new Error(code), { code });
}

function money(value, allowZero = false) {
  if (
    typeof value !== "string" ||
    !MONEY.test(value) ||
    (!allowZero && value === "0") ||
    BigInt(value) > MAX
  ) {
    deny("SVX_P04_EVIDENCE_AMOUNT_DENIED");
  }
  return BigInt(value);
}

function createPhase04VerifiedEvidenceWriter({
  enabled = false
} = {}) {
  if (enabled !== true) {
    deny("SVX_P04_EVIDENCE_WRITER_DISABLED");
  }

  return async function writeVerifiedEvidence({
    client,
    request
  } = {}) {
    if (
      !client ||
      typeof client.query !== "function" ||
      !request ||
      typeof request !== "object" ||
      Array.isArray(request) ||
      !ID.test(request.tenantId || "") ||
      !ID.test(request.intentId || "") ||
      !ID.test(request.attemptId || "") ||
      !ID.test(request.commissionPolicyId || "") ||
      !PROVIDER_ID.test(request.providerTransactionId || "") ||
      !/^[A-Za-z0-9_-]{12,100}$/.test(request.reference || "") ||
      request.currency !== "RWF" ||
      request.commissionRateBps !== 300 ||
      request.evidenceSource !==
        "FLUTTERWAVE_V3_AUTHENTICATED_GET" ||
      !HASH.test(request.providerPayloadSha256 || "") ||
      typeof request.providerVerifiedAt !== "string" ||
      !Number.isFinite(Date.parse(request.providerVerifiedAt)) ||
      request.financialReleaseAuthorized !== false ||
      request.payoutAuthorized !== false
    ) {
      deny("SVX_P04_TRUSTED_PROVIDER_EVIDENCE_REQUIRED");
    }

    const gross = money(request.amount);
    const fee = money(request.providerFeeAmount, true);
    const settled = money(
      request.providerSettlementAmount,
      true
    );

    if (fee + settled !== gross) {
      deny("SVX_P04_PROVIDER_FEE_MISMATCH");
    }

    const verifiedAt = new Date(
      request.providerVerifiedAt
    );

    if (
      verifiedAt.getTime() > Date.now() + 300000 ||
      Date.now() - verifiedAt.getTime() > 86400000
    ) {
      deny("SVX_P04_PROVIDER_EVIDENCE_STALE");
    }

    /*
     * Derive the immutable commission snapshot from
     * the database, not from browser-supplied amounts.
     *
     * The attempt, intent and approved seller fee
     * policy must all belong to the same tenant.
     *
     * Missing RLS/INSERT authority fails closed.
     */
    // The database consistency guard requires a VERIFIED attempt before
    // the verified-transaction INSERT. Both writes use the same restricted
    // PostgreSQL transaction and are rolled back together on failure.
    // This cannot grant posting permission or authenticate a provider result.
    const transition = await client.query(
      `UPDATE public."MarketplacePaymentAttempt"
       SET "status" = 'VERIFIED',
           "providerTransactionId" = $4::text,
           "verifiedAt" = $5::timestamptz
       WHERE "id" = $3::text
         AND "tenantId" = $1::text
         AND "intentId" = $2::text
         AND "provider" = 'FLUTTERWAVE'
         AND "status" = 'PENDING'
         AND (
           "providerTransactionId" IS NULL
           OR "providerTransactionId" = $4::text
         )
         AND "checkoutReference" = $6::text
         AND "amount" = $7::bigint
         AND "currency" = 'RWF'
       RETURNING "id"`,
      [request.tenantId, request.intentId, request.attemptId,
       request.providerTransactionId, request.providerVerifiedAt,
       request.reference, request.amount]
    );

    if (transition?.rows?.length !== 1) {
      // Idempotent re-entry is allowed only if this exact attempt was
      // previously verified with the same immutable provider facts.
      const prior = await client.query(
        `SELECT "id"
         FROM public."MarketplacePaymentAttempt"
         WHERE "id" = $3::text
           AND "tenantId" = $1::text
           AND "intentId" = $2::text
           AND "provider" = 'FLUTTERWAVE'
           AND "status" = 'VERIFIED'
           AND "providerTransactionId" = $4::text
           AND "checkoutReference" = $5::text
           AND "amount" = $6::bigint
           AND "currency" = 'RWF'
           AND "verifiedAt" IS NOT NULL
         FOR SHARE`,
        [request.tenantId, request.intentId, request.attemptId,
         request.providerTransactionId, request.reference, request.amount]
      );
      if (prior?.rows?.length !== 1) {
        deny("SVX_P04_VERIFIED_ATTEMPT_NOT_CONFIRMED");
      }
    }

    const written = await client.query(
      `INSERT INTO public."MarketplaceVerifiedTransaction" (
         "id", "tenantId", "intentId", "attemptId",
         "provider", "providerTransactionId",
         "amount", "currency", "verifiedAt",
         "evidence", "commissionSnapshot"
       )
       SELECT
         'svxv_' || md5(
           i."id" || ':' || a."id" || ':' || $4::text
         ),
         i."tenantId",
         i."id",
         a."id",
         'FLUTTERWAVE',
         $4::text,
         $6::bigint,
         'RWF',
         ($10::timestamptz AT TIME ZONE 'UTC')::timestamp(3),
         jsonb_build_object(
           'evidenceSource',
             'FLUTTERWAVE_V3_AUTHENTICATED_GET',
           'providerPaymentVerified', true,
           'providerFeeVerified', true,
           'feeBearer', 'SELLER',
           'reference', $5::text,
           'providerTransactionId', $4::text,
           'amount', $6::text,
           'currency', 'RWF',
           'providerFeeAmount', $7::text,
           'providerSettlementAmount', $8::text,
           'providerPayloadSha256', $9::text
         ),
         jsonb_build_object(
           'policyId', i."commissionPolicyId",
           'baseAmount', i."commissionBaseAmount"::text,
           'rateBps', i."commissionRateBps",
           'baseKind', i."commissionBaseKind",
           'approvedAt',
             to_char(
               i."commissionApprovedAt",
               'YYYY-MM-DD"T"HH24:MI:SS.MS'
             )
         )
       FROM public."MarketplacePaymentIntent" i
       JOIN public."MarketplacePaymentAttempt" a
         ON a."intentId" = i."id"
        AND a."tenantId" = i."tenantId"
       WHERE i."tenantId" = $1::text
         AND i."id" = $2::text
         AND a."id" = $3::text
         AND a."checkoutReference" = $5::text
         AND i."status" = 'PROCESSING'
         AND i."currency" = 'RWF'
         AND i."amount" = $6::bigint
         AND i."commissionRateBps" = 300
         AND i."commissionBaseKind" = 'ITEM_SUBTOTAL'
         AND i."commissionApprovedAt" IS NOT NULL
         AND a."provider" = 'FLUTTERWAVE'
         AND EXISTS (
           SELECT 1
           FROM public."MarketplaceWeb05SellerFeePolicy" p
           WHERE p."tenantId" = i."tenantId"
             AND p."commissionPolicyId" =
                 i."commissionPolicyId"
             AND p."commissionRateBps" = 300
             AND p."provider" = 'FLUTTERWAVE'
             AND p."countryCode" = 'RW'
             AND p."currency" = 'RWF'
             AND p."feeMeasurement" = 'VERIFIED_PROVIDER_ACTUAL'
             AND p."approvalStatus" = 'APPROVED'
             AND p."feeBearer" = 'SELLER'
             AND p."approvedAt" IS NOT NULL
             AND p."approvedByPlatformUserId" IS NOT NULL
         )
       ON CONFLICT DO NOTHING
       RETURNING "id"`,
      [
        request.tenantId,
        request.intentId,
        request.attemptId,
        request.providerTransactionId,
        request.reference,
        request.amount,
        request.providerFeeAmount,
        request.providerSettlementAmount,
        request.providerPayloadSha256,
        request.providerVerifiedAt
      ]
    );

    if (!Array.isArray(written?.rows)) {
      deny("SVX_P04_VERIFIED_INSERT_INVALID");
    }

    /*
     * A duplicate INSERT cannot be treated as success
     * until the existing record is checked.
     */
    const existing = await client.query(
      `SELECT "id"
       FROM public."MarketplaceVerifiedTransaction"
       WHERE "tenantId" = $1::text
         AND "intentId" = $2::text
         AND "attemptId" = $3::text
         AND "providerTransactionId" = $4::text
         AND "amount" = $5::bigint
         AND "currency" = 'RWF'
         AND "commissionSnapshot"->>'rateBps' = '300'
         AND "evidence"->>'providerPayloadSha256' = $6::text
         AND "evidence"->>'providerFeeAmount' = $7::text
         AND "evidence"->>'providerSettlementAmount' = $8::text
       `,
      [
        request.tenantId,
        request.intentId,
        request.attemptId,
        request.providerTransactionId,
        request.amount,
        request.providerPayloadSha256,
        request.providerFeeAmount,
        request.providerSettlementAmount
      ]
    );

    if (
      existing?.rows?.length !== 1 ||
      !ID.test(existing.rows[0].id || "")
    ) {
      deny("SVX_P04_VERIFIED_RECORD_NOT_CONFIRMED");
    }

    const verifiedId = existing.rows[0].id;

    /*
     * Reuse the existing SECURITY DEFINER custody
     * function. The function independently verifies
     * the associated verified transaction.
     */
    const custody = await client.query(
      `SELECT public."marketplaceWeb05CaptureEvidence"(
         'PAYMENT',
         $1::text,
         $2::text,
         'FLUTTERWAVE',
         $3::text,
         'RWF',
         $4::bigint,
         $5::text,
         $6::timestamptz
       ) AS result`,
      [
        request.tenantId,
        verifiedId,
        request.providerTransactionId,
        request.amount,
        request.providerPayloadSha256,
        request.providerVerifiedAt
      ]
    );

    if (
      custody?.rows?.length !== 1 ||
      !custody.rows[0]?.result
    ) {
      deny("SVX_P04_RECEIPT_CUSTODY_NOT_CONFIRMED");
    }

    return Object.freeze({
      persisted: true,
      custodyPersisted: true,
      providerAuthenticated: true,
      commissionRateBps: 300,
      tenantId: request.tenantId,
      intentId: request.intentId,
      attemptId: request.attemptId,
      providerTransactionId:
        request.providerTransactionId,
      financialReleaseAuthorized: false,
      payoutAuthorized: false
    });
  };
}

module.exports = Object.freeze({
  createPhase04VerifiedEvidenceWriter
});
