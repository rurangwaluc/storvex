"use strict";

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const TOKEN = /^[a-f0-9]{64}$/;

function deny() {
  const error = new Error(
    "MARKETPLACE_PROTECTED_LEDGER_READ_DENIED"
  );
  error.code = "MARKETPLACE_PROTECTED_LEDGER_READ_DENIED";
  throw error;
}

/*
 * Review-only Prisma adapter.
 *
 * The caller must supply a transaction from a separately
 * authenticated RESTRICTED financial database connection.
 *
 * This module does not create connections or routes.
 * It does not establish the identity of the supplied tx.
 * No application-role fallback is permitted by design,
 * but connection provenance needs integration verification.
 */
async function readProtectedLedgerDraft({
  tx,
  sessionToken,
  tenantId,
  requestId,
} = {}) {
  if (
    typeof tx?.$queryRaw !== "function" ||
    typeof sessionToken !== "string" ||
    !TOKEN.test(sessionToken) ||
    !ID.test(tenantId || "") ||
    !ID.test(requestId || "")
  ) {
    deny();
  }

  let rows;

  try {
    rows = await tx.$queryRaw`
      SELECT *
      FROM public."marketplaceProtectedLedgerReadDraft"(
        ${sessionToken}::text,
        ${tenantId}::text,
        ${requestId}::text
      )
    `;
  } catch {
    deny();
  }

  if (!Array.isArray(rows) || rows.length === 0) {
    deny();
  }

  const seenEntries = new Set();

  for (const row of rows) {
    if (
      !row ||
      typeof row.eventId !== "string" ||
      typeof row.eventReference !== "string" ||
      typeof row.eventType !== "string" ||
      !(row.postedAt instanceof Date) ||
      Number.isNaN(row.postedAt.getTime()) ||
      typeof row.entryId !== "string" ||
      !row.entryId ||
      seenEntries.has(row.entryId) ||
      typeof row.accountCode !== "string" ||
      !row.accountCode ||
      !["DEBIT", "CREDIT"].includes(row.side) ||
      typeof row.amount !== "bigint" ||
      row.amount <= 0n
    ) {
      deny();
    }

    seenEntries.add(row.entryId);
  }

  return Object.freeze({
    reviewOnly: true,
    protectedFunctionCalled: true,
    returnedEntryCount: rows.length,
    authoritativeEvidenceVerified: false,
    concurrentRevocationVerified: false,
    settlementApprovalAllowed: false,
    payoutAllowed: false,
    financialOperationsEnabled: false,
  });
}

module.exports = Object.freeze({
  readProtectedLedgerDraft,
});
