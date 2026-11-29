"use strict";
/* Dedicated WEB-05 connection: no regular application role, no direct table
 * access, no route, no financial writes. Disabled until SQL is independently
 * reviewed and provisioned. Not a replacement for auth inside protected SQL.
 */
const { PrismaClient } = require("@prisma/client");
const LEGACY_ROLE = "storvex_web05_runtime";

function expectedRole() {
  const env = process.env;

  if (
    env.NODE_ENV === "development" &&
    env.STORVEX_MARKETPLACE_FLW_SANDBOX === "true" &&
    env.STORVEX_M6_RECORDED_ACCOUNTING_READ_ENABLED === "true" &&
    env.FLUTTERWAVE_LIVE_ENABLED === "false" &&
    env.STORVEX_MARKETPLACE_FLW_LIVE_ENABLED === "false" &&
    env.STORVEX_M6_LIVE_PILOT_ENABLED === "false"
  ) {
    try {
      const primary = new URL(env.DATABASE_URL);
      const restricted = new URL(
        env.STORVEX_WEB05_RESTRICTED_DATABASE_URL
      );

      const database =
        "/storvex_m6_genuine_test_20261125_273de3";

      if (
        primary.pathname === database &&
        restricted.pathname === database &&
        restricted.username ===
          "storvex_m6_seller_financial_read"
      ) return "storvex_m6_seller_financial_read";

    } catch {}
  }

  return LEGACY_ROLE;
}
let client;
let verified;
function inspectConfig() {
  const raw = process.env.STORVEX_WEB05_RESTRICTED_DATABASE_URL;
  const primary = process.env.DATABASE_URL;
  if (!raw || !primary) return null;
  try {
    const a = new URL(raw), b = new URL(primary);
    const pg = x => x.protocol === "postgresql:" || x.protocol === "postgres:";
    if (!pg(a) || !pg(b) || a.username !== expectedRole() || a.username === b.username ||
        a.hostname !== b.hostname || (a.port || "5432") !== (b.port || "5432") ||
        decodeURIComponent(a.pathname) !== decodeURIComponent(b.pathname) ||
        !a.password || a.hash || a.search) return null;
    return raw;
  } catch { return null; }
}
async function verifiedClient() {
  const url = inspectConfig();
  if (!url) throw new Error("WEB05_RESTRICTED_DB_NOT_CONFIGURED");
  if (!client) client = new PrismaClient({ datasources: { db: { url } } });
  if (!verified) verified = (async () => {
    const rows = await client.$queryRaw`
      SELECT current_user AS role,
        r.rolsuper AS superuser, r.rolbypassrls AS bypass_rls,
        r.rolcreaterole AS create_role,
        has_table_privilege(current_user, 'public."MarketplaceLedgerEntry"', 'SELECT') AS ledger_read,
        has_table_privilege(current_user, 'public."MarketplaceLedgerEvent"', 'SELECT') AS event_read,
        has_table_privilege(current_user, 'public."MarketplaceSettlement"', 'SELECT') AS settlement_read,
        has_table_privilege(current_user, 'public."StorvexAccountSession"', 'SELECT') AS session_read,
        has_table_privilege(current_user, 'public."StorvexAccountSession"', 'UPDATE') AS session_write,
        has_function_privilege(current_user,
          'public."marketplaceSellerFinancialSummaryByOrder"(text,text,text,text,text)', 'EXECUTE') AS execute_allowed
      FROM pg_roles r WHERE r.rolname = current_user
    `;
    const r = rows?.[0];
    if (rows.length !== 1 || r.role !== expectedRole() || r.superuser || r.bypass_rls ||
        r.create_role || r.ledger_read || r.event_read || r.settlement_read ||
        r.session_read || r.session_write || !r.execute_allowed)
      throw new Error("WEB05_RESTRICTED_DB_ROLE_INVALID");
    return client;
  })().catch(e => { verified = undefined; throw e; });
  return verified;
}
const db = Object.freeze({
  async $queryRaw(strings, ...values) {
    const connection = await verifiedClient();
    return connection.$queryRaw(strings, ...values);
  },
});
module.exports = Object.freeze({ getWeb05RestrictedDb: () => db });
