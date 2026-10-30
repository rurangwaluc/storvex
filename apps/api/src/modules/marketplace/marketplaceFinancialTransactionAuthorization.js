"use strict";

const crypto = require("node:crypto");

const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const TOKEN_PATTERN = /^[a-f0-9]{64}$/;

function deny() {
  const error = new Error(
    "Marketplace financial transaction authorization denied"
  );
  error.code = "MARKETPLACE_FINANCIAL_TRANSACTION_DENIED";
  throw error;
}

function validId(value) {
  return typeof value === "string" &&
    ID_PATTERN.test(value);
}

/**
 * Read-only authorization inspection within an existing transaction.
 *
 * The caller must provide:
 * - a previously authenticated financial Owner context;
 * - the raw account-session token from the trusted cookie parser;
 * - the transaction client, NOT the global Prisma client.
 *
 * This module does NOT independently authenticate HTTP requests.
 * It cannot safely authorize a financial write on its own.
 *
 * Locking protects the inspected rows for the transaction lifetime.
 * Financial writes remain disabled pending concurrency integration
 * and revocation-path verification.
 */
async function inspectMarketplaceFinancialTransaction({
  tx,
  owner,
  sessionToken,
  now = () => new Date(),
} = {}) {
  if (
    typeof tx?.$queryRaw !== "function" ||
    !owner ||
    !validId(owner.accountId) ||
    !validId(owner.membershipId) ||
    !validId(owner.tenantId) ||
    typeof sessionToken !== "string" ||
    !TOKEN_PATTERN.test(sessionToken) ||
    typeof now !== "function"
  ) {
    deny();
  }

  const tokenHash = crypto.createHash("sha256")
    .update(sessionToken, "utf8")
    .digest("hex");

  // One locked database snapshot. No trust in client-provided
  // role, account status, membership status, or business status.
  //
  // All four row locks are acquired in this transaction.
  // Production usage requires coordinated revocation behavior
  // and concurrency testing before enabling writes.
  let rows;
  try {
    rows = await tx.$queryRaw`
      SELECT
        a.id AS "accountId",
        a.status AS "accountStatus",
        a."emailVerifiedAt" AS "emailVerifiedAt",
        s.id AS "sessionId",
        s."isRevoked" AS "isRevoked",
        s."expiresAt" AS "expiresAt",
        m.id AS "membershipId",
        m.role::text AS "role",
        m.status::text AS "membershipStatus",
        t.id AS "tenantId",
        t.status::text AS "tenantStatus"
      FROM "StorvexAccount" a
      JOIN "StorvexAccountSession" s
        ON s."accountId" = a.id
      JOIN "StorvexBusinessMembership" m
        ON m."accountId" = a.id
      JOIN "Tenant" t
        ON t.id = m."tenantId"
      WHERE a.id = ${owner.accountId}
        AND s."tokenId" = ${tokenHash}
        AND m.id = ${owner.membershipId}
        AND m."tenantId" = ${owner.tenantId}
      FOR UPDATE OF a, s, m, t
    `;
  } catch {
    // Database failures must not become authorization grants.
    deny();
  }

  if (!Array.isArray(rows) || rows.length !== 1) {
    deny();
  }

  const record = rows[0];
  let checkedAt;
  try {
    checkedAt = now();
  } catch {
    deny();
  }

  if (
    !(checkedAt instanceof Date) ||
    !Number.isFinite(checkedAt.getTime()) ||
    !record ||
    record.accountId !== owner.accountId ||
    record.membershipId !== owner.membershipId ||
    record.tenantId !== owner.tenantId ||
    !validId(record.sessionId) ||
    record.accountStatus !== "ACTIVE" ||
    !(record.emailVerifiedAt instanceof Date) ||
    !Number.isFinite(record.emailVerifiedAt.getTime()) ||
    record.isRevoked !== false ||
    !(record.expiresAt instanceof Date) ||
    !(record.expiresAt.getTime() > checkedAt.getTime()) ||
    record.membershipStatus !== "ACTIVE" ||
    record.role !== "OWNER" ||
    record.tenantStatus !== "ACTIVE"
  ) {
    deny();
  }

  // This is evidence of an inspection, NOT a payment permission.
  return Object.freeze({
    accountId: record.accountId,
    membershipId: record.membershipId,
    tenantId: record.tenantId,
    sessionId: record.sessionId,
    reviewOnly: true,
    transactionInspectionPassed: true,
    concurrentRevocationVerified: false,
    providerOwnershipVerified: false,
    settlementChangesEnabled: false,
    splitCheckoutEnabled: false,
    payoutEnabled: false,
    financialOperationsEnabled: false,
  });
}

module.exports = Object.freeze({
  inspectMarketplaceFinancialTransaction,
});
