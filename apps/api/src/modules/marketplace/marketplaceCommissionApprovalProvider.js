"use strict";

const {
  inspectFinancialConnectionConfig,
} = require("./marketplaceFinancialConnectionConfig");

const ROLE = "storvex_marketplace_approval_executor";

function deny() {
  const error = new Error(
    "MARKETPLACE_COMMISSION_APPROVAL_PROVIDER_DENIED"
  );
  error.code =
    "MARKETPLACE_COMMISSION_APPROVAL_PROVIDER_DENIED";
  throw error;
}

function createMarketplaceCommissionApprovalProvider({
  financialUrl,
  applicationUrl,
  PrismaClientClass,
} = {}) {
  inspectFinancialConnectionConfig({
    financialUrl,
    applicationUrl,
  });

  if (
    new URL(financialUrl).username !== ROLE ||
    typeof PrismaClientClass !== "function"
  ) {
    deny();
  }

  const client = new PrismaClientClass({
    datasources: {
      db: { url: financialUrl },
    },
  });

  if (
    !client ||
    typeof client.$transaction !== "function" ||
    typeof client.$disconnect !== "function"
  ) {
    deny();
  }

  let closed = false;

  const transactionProvider = Object.freeze({
    async $transaction(callback, options = {}) {
      if (
        closed ||
        typeof callback !== "function"
      ) {
        deny();
      }

      const maxWait = Math.min(
        Number.isFinite(options.maxWait)
          ? options.maxWait
          : 3000,
        3000
      );

      const timeout = Math.min(
        Number.isFinite(options.timeout)
          ? options.timeout
          : 10000,
        10000
      );

      if (maxWait <= 0 || timeout <= 0) {
        deny();
      }

      return client.$transaction(async tx => {
        if (typeof tx?.$queryRaw !== "function") {
          deny();
        }

        const identity = await tx.$queryRaw`
          SELECT
            current_user::text AS "dbRole",
            session_user::text AS "sessionRole",
            r.rolsuper AS "isSuperuser",
            r.rolbypassrls AS "bypassesRls"
          FROM pg_catalog.pg_roles r
          WHERE r.rolname = current_user
        `;

        if (
          !Array.isArray(identity) ||
          identity.length !== 1 ||
          identity[0]?.dbRole !== ROLE ||
          identity[0]?.sessionRole !== ROLE ||
          identity[0]?.isSuperuser !== false ||
          identity[0]?.bypassesRls !== false
        ) {
          deny();
        }

        return callback(tx);
      }, { maxWait, timeout });
    },
  });

  return Object.freeze({
    transactionProvider,

    async disconnect() {
      if (!closed) {
        closed = true;
        await client.$disconnect();
      }
    },
  });
}

module.exports = Object.freeze({
  createMarketplaceCommissionApprovalProvider,
});
