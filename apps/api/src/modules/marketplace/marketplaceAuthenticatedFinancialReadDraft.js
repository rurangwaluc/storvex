"use strict";

const {
  inspectMarketplaceFinancialTransaction,
} = require("./marketplaceFinancialTransactionAuthorization");

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const TOKEN = /^[a-f0-9]{64}$/;

function deny() {
  const error = new Error(
    "MARKETPLACE_AUTHENTICATED_FINANCIAL_READ_DENIED"
  );
  error.code =
    "MARKETPLACE_AUTHENTICATED_FINANCIAL_READ_DENIED";
  throw error;
}

/*
 * DB-01 / REVIEW ONLY
 *
 * This module coordinates existing transaction inspection
 * with an injected evidence reader using the SAME tx object.
 *
 * The evidence reader is NOT wired to a database function.
 * No caller can use this module to enable financial writes.
 *
 * Transaction authenticity, database privileges, trusted
 * cookie extraction and concurrency safety must be proven
 * separately before this can become a production route.
 */
async function inspectAndReadFinancialEvidenceDraft({
  tx,
  owner,
  sessionToken,
  requestId,
  readEvidence,
} = {}) {
  if (
    !tx ||
    typeof tx.$queryRaw !== "function" ||
    typeof readEvidence !== "function" ||
    !owner ||
    typeof owner !== "object" ||
    !ID.test(owner.accountId || "") ||
    !ID.test(owner.membershipId || "") ||
    !ID.test(owner.tenantId || "") ||
    !ID.test(requestId || "") ||
    !TOKEN.test(sessionToken || "")
  ) {
    deny();
  }

  let authorization;

  try {
    authorization =
      await inspectMarketplaceFinancialTransaction({
        tx,
        owner,
        sessionToken,
      });
  } catch {
    deny();
  }

  if (
    !authorization ||
    authorization.transactionInspectionPassed !== true ||
    authorization.accountId !== owner.accountId ||
    authorization.membershipId !== owner.membershipId ||
    authorization.tenantId !== owner.tenantId ||
    authorization.reviewOnly !== true ||
    authorization.financialOperationsEnabled !== false ||
    authorization.settlementChangesEnabled !== false ||
    authorization.payoutEnabled !== false
  ) {
    deny();
  }

  let evidence;

  try {
    evidence = await readEvidence({
      tx,
      tenantId: authorization.tenantId,
      requestId,
    });
  } catch {
    deny();
  }

  if (
    !evidence ||
    typeof evidence !== "object" ||
    evidence.tenantId !== authorization.tenantId ||
    evidence.requestId !== requestId ||
    evidence.authoritativeEvidenceVerified !== false ||
    evidence.settlementApprovalAllowed !== false ||
    evidence.payoutAllowed !== false
  ) {
    deny();
  }

  return Object.freeze({
    tenantId: authorization.tenantId,
    requestId,
    reviewOnly: true,
    transactionInspectionPassed: true,
    evidenceReadCompleted: true,
    authoritativeEvidenceVerified: false,
    concurrentRevocationVerified: false,
    financialOperationsEnabled: false,
    settlementApprovalAllowed: false,
    payoutAllowed: false,
  });
}

module.exports = Object.freeze({
  inspectAndReadFinancialEvidenceDraft,
});
