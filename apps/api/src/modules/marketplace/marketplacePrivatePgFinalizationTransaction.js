"use strict";
/**
 * Private, TEST-only PostgreSQL transaction runner for verified marketplace payment
 * finalization. A role assertion is backed by PostgreSQL introspection, not a JS flag.
 * No SQL posting implementation, HTTP exposure, role grants, or provider credentials.
 */
const IDENTIFIER = /^[a-z_][a-z0-9_]{0,62}$/;
function denied(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}
function assertPrivateTestRuntime(env) {
  if (env.NODE_ENV !== 'development' ||
      env.STORVEX_MARKETPLACE_FLW_SANDBOX !== 'true' ||
      env.FLUTTERWAVE_LIVE_ENABLED === 'true' ||
      env.STORVEX_PRIVATE_FINALIZER_ENABLED !== 'true') {
    throw denied('SVX_PRIVATE_POSTGRES_DISABLED');
  }
}
function createRestrictedFinalizationTransactionRunner({env = {}, connect, expectedRole, postingAdapter, postingApproved = false} = {}) {
  assertPrivateTestRuntime(env);
  if (typeof connect !== 'function' || typeof expectedRole !== 'string' || !IDENTIFIER.test(expectedRole)) {
    throw denied('SVX_RESTRICTED_DATABASE_CONFIGURATION_REQUIRED');
  }
  if (expectedRole === 'postgres' || expectedRole === 'public' || expectedRole === 'prisma' || expectedRole === 'storvex_marketplace_ledger_owner') {
    throw denied('SVX_RESTRICTED_ROLE_DENIED');
  }
  const releaseEnabled = postingApproved === true &&
    env.STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED === 'true' &&
    typeof postingAdapter === 'function';

  return async function runRestrictedTransaction(callback) {
    if (typeof callback !== 'function') throw denied('SVX_PRIVATE_CALLBACK_REQUIRED');
    const client = await connect();
    if (!client || typeof client.query !== 'function' || typeof client.release !== 'function') {
      throw denied('SVX_PRIVATE_POSTGRES_CLIENT_REQUIRED');
    }
    let started = false;
    let committed = false;
    let postingCompleted = false;
    try {
      await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE READ WRITE');
      started = true;
      // Privilege check performed by PostgreSQL before the first callback query.
      const check = await client.query(`
        SELECT current_user AS role_name, r.rolsuper, r.rolbypassrls,
               r.rolcreatedb, r.rolcreaterole, r.rolreplication,
               has_table_privilege(current_user, 'public."MarketplaceLedgerEvent"', 'INSERT') AS ledger_insert,
               has_table_privilege(current_user, 'public."MarketplaceLedgerEntry"', 'INSERT') AS entry_insert
        FROM pg_catalog.pg_roles r WHERE r.rolname = current_user
      `);
      const role = check?.rows?.[0];
      if (!role || role.role_name !== expectedRole ||
          role.rolsuper !== false || role.rolbypassrls !== false ||
          role.rolcreatedb !== false || role.rolcreaterole !== false ||
          role.rolreplication !== false || role.ledger_insert !== false || role.entry_insert !== false) {
        throw denied('SVX_POSTGRES_RESTRICTED_ROLE_UNVERIFIED');
      }
      const tx = Object.freeze({
        restrictedPostingRole: true,
        query: (sql, params) => {
          // Caller MUST provide parameterized SQL; no arbitrary multi-statements.
          if (typeof sql !== 'string' || !Array.isArray(params) ||
              !/^\s*SELECT\s+/i.test(sql) || /;/.test(sql)) {
            throw denied('SVX_PRIVATE_QUERY_NOT_ALLOWED');
          }
          return client.query(sql, params);
        },
        finalizeVerifiedBuyerPayment: async (request) => {
          if (!releaseEnabled) {
            throw denied('SVX_POSTGRES_POSTING_FUNCTION_NOT_APPROVED');
          }
          if (postingCompleted) {
            throw denied('SVX_PRIVATE_DOUBLE_POST_DENIED');
          }
          if (!request || typeof request !== 'object' ||
              Array.isArray(request) ||
              request.financialReleaseAuthorized !== false ||
              request.payoutAuthorized !== false) {
            throw denied('SVX_PRIVATE_POSTING_INPUT_DENIED');
          }

          const result = await postingAdapter({ client, request });

          if (!result ||
              !['NEW', 'DUPLICATE'].includes(result.disposition) ||
              result.evidencePersisted !== true ||
              result.ledgerPosted !== true ||
              result.journalBalanced !== true ||
              result.paymentIntentStatus !== 'PAID' ||
              result.financialReleaseAuthorized !== false ||
              result.payoutAuthorized !== false ||
              typeof result.ledgerEventId !== 'string' ||
              !/^[A-Za-z0-9_-]{1,100}$/.test(result.ledgerEventId)) {
            throw denied('SVX_PRIVATE_POSTING_RESULT_DENIED');
          }

          postingCompleted = true;
          return Object.freeze({ ...result });
        }
      });
      const outcome = await callback(tx);

      if (!postingCompleted) {
        throw denied('SVX_PRIVATE_POSTING_NOT_CONNECTED');
      }
      if (!outcome ||
          outcome.ledgerPosted !== true ||
          outcome.evidencePersisted !== true ||
          outcome.journalBalanced !== true ||
          outcome.paymentIntentStatus !== 'PAID' ||
          outcome.financialReleaseAuthorized !== false ||
          outcome.payoutAuthorized !== false) {
        throw denied('SVX_PRIVATE_COMMIT_EVIDENCE_DENIED');
      }

      await client.query('COMMIT');
      committed = true;
      return outcome;
    } catch (error) {
      if (started && !committed) {
        try { await client.query('ROLLBACK'); } catch (rollbackError) {
          error.rollbackErrorCode = 'SVX_ROLLBACK_FAILED';
        }
      }
      throw error;
    } finally {
      client.release();
    }
  };
}
module.exports = Object.freeze({createRestrictedFinalizationTransactionRunner});
