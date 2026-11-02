"use strict";
/* BE-08 review-only restricted executor. SQL remains uninstalled.
 * The caller must be a trusted backend service with dedicated DB EXECUTE-only rights.
 * Browser data / journal previews are never accepted as financial authority.
 */
function fail(code) { const e = new Error(code); e.code = code; throw e; }
const id = s => typeof s === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(s);
async function executeVerifiedPosting({tx, tenantId, verifiedTransactionId, executionContext} = {}) {
  if (!tx || typeof tx.$queryRaw !== 'function' || !tx.__marketplaceRestrictedPostingExecutor ||
      tx.__marketplaceRestrictedPostingExecutor !== true ||
      !executionContext || executionContext.source !== 'TRUSTED_BACKEND_WORKER' ||
      executionContext.liveFinancialOperations !== false ||
      !id(tenantId) || !id(verifiedTransactionId)) fail('BE08_EXECUTOR_UNAUTHORIZED');
  let rows;
  try {
    // Query-template API: parameterized Prisma raw SQL, no user-injected identifiers.
    rows = await tx.$queryRaw`SELECT disposition, ledger_event_id, journal_lines FROM public."marketplacePostVerifiedPaymentRealSchemaDraft"(${tenantId}::text, ${verifiedTransactionId}::text)`;
  } catch { fail('BE08_POSTING_REJECTED'); }
  if (!Array.isArray(rows) || rows.length !== 1 || !rows[0] ||
      !['NEW','DUPLICATE'].includes(rows[0].disposition) ||
      typeof rows[0].ledger_event_id !== 'string' ||
      !/^[A-Za-z0-9_-]{1,100}$/.test(rows[0].ledger_event_id) ||
      !Number.isInteger(rows[0].journal_lines) || rows[0].journal_lines < 2)
    fail('BE08_POSTING_RESPONSE_INVALID');
  return Object.freeze({ disposition:rows[0].disposition, ledgerEventId:rows[0].ledger_event_id, journalLines: rows[0].journal_lines, reviewOnly:true });
}
module.exports = {executeVerifiedPosting};
