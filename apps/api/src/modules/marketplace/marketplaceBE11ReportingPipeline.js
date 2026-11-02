"use strict";

const {
  withLockedReportingAuthorization,
} = require("./marketplaceBE11ReportingAuthorization");

const {
  report,
} = require("./marketplaceBE11OperationalService");

const {
  classifyAlert,
  guardOperations,
} = require("./marketplaceBE11Operations");

const DISABLED_FINANCE = Object.freeze({
  financialOperationsEnabled: false,
  payoutEnabled: false,
  collectionEnabled: false,
  postingEnabled: false,
  providerTransfersEnabled: false,
});

function deny() {
  const error = new Error("BE11_REPORT_UNAVAILABLE");
  error.code = "BE11_REPORT_UNAVAILABLE";
  throw error;
}

function summarizeAlerts(tenantId, counts) {
  const definitions = [
    {
      status: "MISMATCH",
      count: counts.reconciliationMismatches,
      ageSeconds: 0,
      attempts: 0,
    },
    {
      status: "REVIEW",
      count: counts.manualReviews,
      ageSeconds: 0,
      attempts: 0,
    },
    {
      status: "RETRY_DEFERRED",
      count: counts.deferredRetries,
      ageSeconds: 0,
      attempts: 0,
    },
  ];

  return Object.freeze(
    definitions.flatMap((item) => {
      if (
        !Number.isSafeInteger(item.count) ||
        item.count < 0 ||
        item.count > 1000000000
      ) {
        deny();
      }

      if (item.count === 0) return [];

      // Aggregate counts have no ages or individual attempt counts.
      // Never invent overdue/exhausted conditions.
      const alert = classifyAlert({
        tenantId,
        status: item.status,
        ageSeconds: item.ageSeconds,
        attempts: item.attempts,
      });

      if (!alert) return [];

      return [{
        code: alert.code,
        severity: alert.severity,
        count: item.count,
      }];
    })
  );
}

async function readOperationalSnapshot({
  user,
  prisma,
  log,
}) {
  guardOperations(DISABLED_FINANCE);

  if (
    !prisma ||
    typeof prisma.$transaction !== "function"
  ) {
    deny();
  }

  return withLockedReportingAuthorization({
    user,
    prisma,

    execute: async ({
      transaction,
      trustedAuthorization,
    }) => {
      const tenantId = trustedAuthorization.tenantId;

      const counts = await report({
        trustedAuthorization,
        tenantId,
        config: DISABLED_FINANCE,
        log,

        query: async (statement, parameters) => {
          if (
            statement !==
              'SELECT * FROM public."marketplaceBE11ReadOperationalCounts"($1)' ||
            !Array.isArray(parameters) ||
            parameters.length !== 1 ||
            parameters[0] !== tenantId
          ) {
            deny();
          }

          // Same transaction as the authorization row locks.
          return transaction.$queryRaw`
            SELECT *
            FROM public."marketplaceBE11ReadOperationalCounts"(${tenantId})
          `;
        },
      });

      return Object.freeze({
        ...counts,
        alerts: summarizeAlerts(tenantId, counts),
        automaticRetryEnabled: false,
        automaticPayoutEnabled: false,
      });
    },
  });
}

module.exports = {
  readOperationalSnapshot,
  summarizeAlerts,
  DISABLED_FINANCE,
};
