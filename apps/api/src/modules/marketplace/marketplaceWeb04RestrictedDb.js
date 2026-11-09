"use strict";
// Dedicated SQL-only connection for WEB-04 dispute functions.
// This wrapper fails closed until a separately provisioned, restricted DB login
// is installed. It deliberately exposes only tagged SQL and transactions.
const { PrismaClient } = require("@prisma/client");
const REQUIRED_ROLE = "storvex_web04_runtime";
let client;
let verified;

function connectionConfig() {
  const value = process.env.STORVEX_WEB04_RESTRICTED_DATABASE_URL;
  const primary = process.env.DATABASE_URL;
  if (!value || !primary) return null;
  let a, b;
  try { a = new URL(value); b = new URL(primary); } catch { return null; }
  if (!/^postgres(ql)?:$/.test(a.protocol) || a.username !== REQUIRED_ROLE ||
      a.username === b.username ||
      a.hostname !== b.hostname || a.port !== b.port ||
      decodeURIComponent(a.pathname) !== decodeURIComponent(b.pathname)) return null;
  return value;
}

async function verifiedClient() {
  const url = connectionConfig();
  if (!url) throw new Error("WEB04_RESTRICTED_DATABASE_NOT_CONFIGURED");
  if (!client) {
    client = new PrismaClient({ datasources: { db: { url } } });
  }
  if (!verified) {
    verified = (async () => {
      const rows = await client.$queryRaw`
        SELECT current_user AS role, current_database() AS database,
          r.rolsuper AS superuser, r.rolbypassrls AS bypass_rls,
          r.rolcreaterole AS create_role,
          has_table_privilege(current_user, 'public."StorvexAccountSession"', 'SELECT') AS session_read,
          has_table_privilege(current_user, 'public."StorvexAccountSession"', 'UPDATE') AS session_write,
          has_table_privilege(current_user, 'public."MarketplaceRequest"', 'SELECT') AS order_read,
          has_table_privilege(current_user, 'public."MarketplaceDisputeCase"', 'SELECT') AS case_read,
          has_table_privilege(current_user, 'public."MarketplaceDisputeCase"', 'UPDATE') AS case_write,
          has_table_privilege(current_user, 'public."MarketplaceDisputeEvent"', 'INSERT') AS event_write
        FROM pg_roles r WHERE r.rolname = current_user
      `;
      const x = rows[0];
      if (rows.length !== 1 || x.role !== REQUIRED_ROLE ||
          x.superuser || x.bypass_rls || x.create_role || x.session_read ||
          x.session_write || x.order_read || x.case_read || x.case_write || x.event_write) {
        throw new Error("WEB04_RESTRICTED_DATABASE_ROLE_INVALID");
      }
      return client;
    })().catch(err => { verified = undefined; throw err; });
  }
  return verified;
}

const restrictedDb = Object.freeze({
  async $queryRaw(strings, ...values) {
    const db = await verifiedClient();
    return db.$queryRaw(strings, ...values);
  },
  async $transaction(callback, options) {
    const db = await verifiedClient();
    if (typeof callback !== "function") throw new Error("WEB04_TRANSACTION_CALLBACK_REQUIRED");
    return db.$transaction(tx => callback(Object.freeze({
      $queryRaw: (strings, ...values) => tx.$queryRaw(strings, ...values)
    })), options);
  },
});

function getWeb04RestrictedDb() { return restrictedDb; }
module.exports = Object.freeze({ getWeb04RestrictedDb });
