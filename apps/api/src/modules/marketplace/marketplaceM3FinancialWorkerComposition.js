"use strict";

/**
 * Private TEST-only dependency composition for the bounded M3 financial worker.
 * It is intentionally not imported by app.js/server.js and never schedules
 * itself. Both PostgreSQL identities are dedicated, least-privileged logins on
 * one explicitly named disposable acceptance database.
 */
const { createM3CommittedPaymentLoader } = require("./marketplaceM3CommittedPaymentLoader");
const { createM3SandboxVerifiedFinalizer } = require("./marketplaceM3SandboxVerifiedFinalizer");

const ACCEPTANCE_DB = /^storvex_m3_accept_[0-9_]+$/;

function deny(code) {
  throw Object.assign(new Error(code), { code });
}

function parseDatabaseUrl(value) {
  try {
    const url = new URL(value);
    if (!["postgres:", "postgresql:"].includes(url.protocol) ||
        !url.username || !url.password || url.hash || url.search) {
      deny("SVX_M3_FINANCIAL_DATABASE_URL_INVALID");
    }
    return url;
  } catch (error) {
    if (error?.code) throw error;
    deny("SVX_M3_FINANCIAL_DATABASE_URL_INVALID");
  }
}

function assertDatabaseScope(env) {
  const queue = parseDatabaseUrl(env.STORVEX_M3_WEB05_WORKER_DATABASE_URL);
  const finance = parseDatabaseUrl(env.STORVEX_M3_FINANCIAL_DATABASE_URL);
  const queueDb = decodeURIComponent(queue.pathname).slice(1);
  const financeDb = decodeURIComponent(finance.pathname).slice(1);

  if (!ACCEPTANCE_DB.test(queueDb) || queueDb !== financeDb ||
      env.STORVEX_M3_ISOLATED_ACCEPTANCE_DATABASE !== queueDb ||
      queue.hostname !== finance.hostname ||
      (queue.port || "5432") !== (finance.port || "5432") ||
      !["localhost", "127.0.0.1", "::1"].includes(queue.hostname) ||
      queue.username === finance.username ||
      queue.username !== "storvex_web05_custody_login" ||
      finance.username !== "storvex_marketplace_financial_executor") {
    deny("SVX_M3_FINANCIAL_DATABASE_SCOPE_DENIED");
  }

  return Object.freeze({
    databaseName: queueDb,
    queueUrl: queue.toString(),
    financialUrl: finance.toString()
  });
}

async function createM3FinancialWorkerDependencies({
  env = process.env,
  PrismaClient,
  Pool,
  fetchImpl = globalThis.fetch
} = {}) {
  if (env.NODE_ENV !== "development" ||
      env.STORVEX_MARKETPLACE_FLW_SANDBOX !== "true" ||
      env.FLUTTERWAVE_LIVE_ENABLED !== "false" ||
      env.STORVEX_M3_FINANCIAL_RECOVERY_ENABLED !== "true" ||
      env.STORVEX_PRIVATE_FINALIZER_ENABLED !== "true" ||
      env.STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED !== "true" ||
      env.STORVEX_M3_RECOVERY_ENABLED === "true" ||
      env.STORVEX_M3_PRIVATE_WEBHOOK_HOST_ENABLED === "true" ||
      !/^FLWSECK_TEST-[A-Za-z0-9_-]{8,}$/.test(
        env.STORVEX_MARKETPLACE_FLW_TEST_SECRET || ""
      ) || typeof fetchImpl !== "function") {
    deny("SVX_M3_FINANCIAL_COMPOSITION_DISABLED");
  }

  const scope = assertDatabaseScope(env);
  const Prisma = PrismaClient || require("@prisma/client").PrismaClient;
  const PgPool = Pool || require("pg").Pool;
  const queueDb = new Prisma({ datasources: { db: { url: scope.queueUrl } } });
  const financialPool = new PgPool({
    connectionString: scope.financialUrl,
    max: 2,
    idleTimeoutMillis: 5000,
    connectionTimeoutMillis: 5000,
    application_name: "storvex_m3_financial_acceptance_worker"
  });
  const connect = () => financialPool.connect();

  try {
    // Establish and attest both physical LOGIN identities before exposing the
    // dependencies to the worker. Per-transaction role checks still run later.
    const queueProof = await queueDb.$queryRawUnsafe(
      `SELECT current_user::text AS role, r.rolsuper AS superuser,
              r.rolbypassrls AS bypassrls, r.rolinherit AS inherit
       FROM pg_catalog.pg_roles r WHERE r.rolname = current_user`
    );
    const q = queueProof?.[0];
    if (queueProof?.length !== 1 ||
        q.role !== "storvex_web05_custody_login" || q.superuser !== false ||
        q.bypassrls !== false || q.inherit !== false) {
      deny("SVX_M3_FINANCIAL_QUEUE_LOGIN_UNTRUSTED");
    }

    const client = await connect();
    try {
      const proof = await client.query(
        `SELECT current_user AS role, r.rolsuper AS superuser,
                r.rolbypassrls AS bypassrls, r.rolinherit AS inherit,
                has_table_privilege(current_user,
                  'public."MarketplaceLedgerEvent"','INSERT') AS ledger_insert
         FROM pg_catalog.pg_roles r WHERE r.rolname = current_user`
      );
      const p = proof?.rows?.[0];
      if (proof?.rows?.length !== 1 ||
          p.role !== "storvex_marketplace_financial_executor" ||
          p.superuser !== false || p.bypassrls !== false ||
          p.inherit !== false || p.ledger_insert !== false) {
        deny("SVX_M3_FINANCIAL_LOGIN_UNTRUSTED");
      }
    } finally {
      client.release();
    }

    const loadExpected = createM3CommittedPaymentLoader({
      connect,
      expectedRole: "storvex_marketplace_financial_executor"
    });
    const finalizer = createM3SandboxVerifiedFinalizer({
      enabled: true,
      postingApproved: true,
      env,
      connect,
      expectedRole: "storvex_marketplace_financial_executor",
      loadExpected,
      fetchImpl
    });

    let closed = false;
    return Object.freeze({
      queueDb,
      finalizer,
      async close() {
        if (closed) return;
        closed = true;
        await Promise.allSettled([
          queueDb.$disconnect(),
          financialPool.end()
        ]);
      }
    });
  } catch (error) {
    await Promise.allSettled([
      queueDb.$disconnect(),
      financialPool.end()
    ]);
    throw error;
  }
}

module.exports = Object.freeze({
  assertDatabaseScope,
  createM3FinancialWorkerDependencies
});
