"use strict";

/**
 * Loads the immutable, server-owned terms consumed by the M3 finalizer.
 *
 * This adapter accepts only tenant/attempt identifiers from the already leased
 * private queue. Amounts, commission terms, provider identity and fee policy
 * are derived from committed PostgreSQL records. It can reuse the finalizer's
 * SERIALIZABLE transaction or open a short read connection for the preflight
 * read performed before provider verification.
 */
const ID = /^[A-Za-z0-9_-]{1,100}$/;
const ROLE = /^[a-z_][a-z0-9_]{0,62}$/;
const PROVIDER_ID = /^[1-9][0-9]{0,18}$/;
const MONEY = /^(0|[1-9][0-9]*)$/;
const MAX = 9223372036854775807n;

const EXPECTED_SQL = `SELECT
  a."tenantId" AS "tenantId",
  a."id" AS "attemptId",
  i."id" AS "intentId",
  a."checkoutReference" AS "reference",
  a."providerTransactionId" AS "transactionId",
  a."amount"::text AS "amount",
  i."commissionBaseAmount"::text AS "commissionBaseAmount",
  i."commissionPolicyId" AS "commissionPolicyId",
  i."commissionRateBps" AS "commissionRateBps",
  i."commissionBaseKind" AS "commissionBaseKind",
  i."status" AS "intentStatus",
  a."status" AS "attemptStatus",
  i."countryCode" AS "countryCode",
  i."currency" AS "currency"
FROM public."MarketplacePaymentAttempt" a
JOIN public."MarketplacePaymentIntent" i
  ON i."id" = a."intentId"
 AND i."tenantId" = a."tenantId"
WHERE a."tenantId" = $1::text
  AND a."id" = $2::text
  AND a."provider" = 'FLUTTERWAVE'
  AND a."currency" = 'RWF'
  AND a."status" IN ('PENDING', 'VERIFIED')
  AND a."providerTransactionId" ~ '^[1-9][0-9]{0,18}$'
  AND i."countryCode" = 'RW'
  AND i."currency" = 'RWF'
  AND i."status" IN ('PROCESSING', 'PAID')
  AND i."amount" = a."amount"
  AND i."commissionPolicyId" IS NOT NULL
  AND i."commissionBaseAmount" IS NOT NULL
  AND i."commissionBaseAmount" >= 0
  AND i."commissionBaseAmount" <= i."amount"
  AND i."commissionRateBps" = 300
  AND i."commissionBaseKind" = 'ITEM_SUBTOTAL'
  AND i."commissionApprovedAt" IS NOT NULL
  AND EXISTS (
    SELECT 1
    FROM public."MarketplaceWeb05SellerFeePolicy" fp
    WHERE fp."tenantId" = i."tenantId"
      AND fp."commissionPolicyId" = i."commissionPolicyId"
      AND fp."provider" = 'FLUTTERWAVE'
      AND fp."countryCode" = 'RW'
      AND fp."currency" = 'RWF'
      AND fp."feeBearer" = 'SELLER'
      AND fp."feeMeasurement" = 'VERIFIED_PROVIDER_ACTUAL'
      AND fp."commissionRateBps" = 300
      AND fp."approvalStatus" = 'APPROVED'
      AND fp."approvedAt" IS NOT NULL
      AND fp."approvedByPlatformUserId" IS NOT NULL
  )
`;

function deny(code) {
  throw Object.assign(new Error(code), { code });
}

function exactMoney(value, allowZero = false) {
  return typeof value === "string" && MONEY.test(value) &&
    (allowZero || value !== "0") && BigInt(value) <= MAX;
}

function trustedRow(row, tenantId, attemptId) {
  if (!row || row.tenantId !== tenantId || row.attemptId !== attemptId ||
      !ID.test(row.intentId || "") || !ID.test(row.commissionPolicyId || "") ||
      !/^[A-Za-z0-9_-]{12,100}$/.test(row.reference || "") ||
      !PROVIDER_ID.test(row.transactionId || "") ||
      !exactMoney(row.amount) || !exactMoney(row.commissionBaseAmount, true) ||
      BigInt(row.commissionBaseAmount) > BigInt(row.amount) ||
      row.commissionRateBps !== 300 ||
      row.commissionBaseKind !== "ITEM_SUBTOTAL" ||
      !["PROCESSING", "PAID"].includes(row.intentStatus) ||
      !["PENDING", "VERIFIED"].includes(row.attemptStatus) ||
      row.countryCode !== "RW" || row.currency !== "RWF") {
    deny("SVX_M3_EXPECTED_PAYMENT_UNTRUSTED");
  }

  return Object.freeze({
    source: "RESTRICTED_POSTGRES_COMMITTED_CUSTODY",
    tenantId,
    attemptId,
    intentId: row.intentId,
    reference: row.reference,
    transactionId: row.transactionId,
    provider: "FLUTTERWAVE",
    countryCode: "RW",
    currency: "RWF",
    amount: row.amount,
    commissionPolicyId: row.commissionPolicyId,
    commissionRateBps: 300,
    commissionBaseAmount: row.commissionBaseAmount,
    commissionBaseKind: "ITEM_SUBTOTAL",
    approvedFeeBearer: "SELLER",
    intentStatus: row.intentStatus,
    attemptStatus: row.attemptStatus,
    stockReserved: true,
    policyApproved: true,
    providerFeeVerified: false,
    postingAuthorized: false,
    payoutAuthorized: false
  });
}

function createM3CommittedPaymentLoader({ connect, expectedRole } = {}) {
  if (typeof connect !== "function" || !ROLE.test(expectedRole || "") ||
      expectedRole === "postgres" || expectedRole === "public") {
    deny("SVX_M3_EXPECTED_LOADER_CONFIGURATION");
  }

  return async function loadExpected({ tenantId, attemptId, tx } = {}) {
    if (!ID.test(tenantId || "") || !ID.test(attemptId || "")) {
      deny("SVX_M3_EXPECTED_PAYMENT_ID_INVALID");
    }

    let client = null;
    const queryClient = tx || (client = await connect());
    if (typeof queryClient?.query !== "function") {
      client?.release?.();
      deny("SVX_M3_EXPECTED_PAYMENT_DATABASE_REQUIRED");
    }

    try {
      if (!tx) {
        const proof = await queryClient.query(
          `SELECT current_user AS role_name, r.rolsuper, r.rolbypassrls,
                  r.rolcreaterole, r.rolcreatedb
           FROM pg_catalog.pg_roles r WHERE r.rolname = current_user`
        );
        const role = proof?.rows?.[0];
        if (proof?.rows?.length !== 1 || role.role_name !== expectedRole ||
            role.rolsuper !== false || role.rolbypassrls !== false ||
            role.rolcreaterole !== false || role.rolcreatedb !== false) {
          deny("SVX_M3_EXPECTED_PAYMENT_ROLE_UNTRUSTED");
        }
      }

      const result = await queryClient.query(EXPECTED_SQL, [tenantId, attemptId]);
      if (!Array.isArray(result?.rows) || result.rows.length !== 1) {
        deny("SVX_M3_EXPECTED_PAYMENT_NOT_FOUND");
      }
      return trustedRow(result.rows[0], tenantId, attemptId);
    } finally {
      client?.release();
    }
  };
}

module.exports = Object.freeze({
  EXPECTED_SQL,
  createM3CommittedPaymentLoader
});
