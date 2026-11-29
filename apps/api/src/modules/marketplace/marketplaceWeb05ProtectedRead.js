"use strict";
/* WEB-05 read-only protected SQL adapter.
 * Not a route, does not provision the function, and never authorizes payment.
 * Only a separately reviewed SECURITY DEFINER SQL function may attest to
 * payment, ledger, commission and settlement evidence while locking the
 * current account session and membership in a single database transaction.
 */
const {
  formatVerifiedSellerFinancialEvidence,
  formatRecordedAccounting,
  recordedAccountingEnabled,
  unavailable
} =
  require("./marketplaceWeb05SellerFinancialBoundary");

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const TOKEN = /^[a-f0-9]{64}$/;
function valid(x, re) { return typeof x === "string" && re.test(x); }

function createProtectedSellerFinancialRead({ db, enabled = false } = {}) {
  return Object.freeze({
    async read({ owner, sessionToken, requestId } = {}) {
      if (!enabled || !valid(owner?.tenantId, ID) ||
          !valid(owner?.accountId, ID) || !valid(owner?.membershipId, ID) ||
          !valid(sessionToken, TOKEN) || !valid(requestId, ID) ||
          typeof db?.$queryRaw !== "function") return unavailable();
      try {
        // The SQL function MUST validate all identities against live locked
        // records and enforce the order's tenant. Caller-supplied identity is
        // only a lookup hint; it is NOT evidence of authorization.
        const rows = await db.$queryRaw`
          SELECT public."marketplaceSellerFinancialSummaryByOrder"(
            ${owner.tenantId}, ${requestId}, ${owner.accountId},
            ${owner.membershipId}, ${sessionToken}
          ) AS evidence
        `;
        if (!Array.isArray(rows) || rows.length !== 1) return unavailable();
        if (recordedAccountingEnabled()) {
          return formatRecordedAccounting(
            rows[0]?.evidence?.recordedAccounting,
            owner.tenantId,
            requestId
          );
        }
        return formatVerifiedSellerFinancialEvidence(
          rows[0]?.evidence,
          owner.tenantId
        );
      } catch {
        return unavailable();
      }
    },
  });
}

module.exports = Object.freeze({ createProtectedSellerFinancialRead });
