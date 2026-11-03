"use strict";

const {
  withLockedReportingAuthorization,
} = require("./marketplaceBE11ReportingAuthorization");

const { randomUUID } = require("node:crypto");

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
  reportPrisma,
  auditPrisma,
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

          // The separate reporting connection executes while
          // authorization row locks remain held by transaction.
          if (reportPrisma !== undefined) {
            if (
              !reportPrisma ||
              typeof reportPrisma.$queryRaw !== "function"
            ) {
              deny();
            }

            const identity = await reportPrisma.$queryRaw`
              SELECT current_user::text AS role
            `;

            if (
              !Array.isArray(identity) ||
              identity.length !== 1 ||
              identity[0].role !== "storvex_be11_report_login"
            ) {
              deny();
            }

            return reportPrisma.$queryRaw`
              SELECT *
              FROM public."marketplaceBE11ReadOperationalCounts"(${tenantId})
            `;
          }

          // Internal/test transaction adapter. The HTTP route
          // must always supply the restricted reportPrisma.
          return transaction.$queryRaw`
            SELECT *
            FROM public."marketplaceBE11ReadOperationalCounts"(${tenantId})
          `;
        },
      });

      const alerts = summarizeAlerts(tenantId, counts);

      // The actual HTTP route must supply a separately restricted
      // observer login. Never fall back to the primary DB connection.
      if (auditPrisma !== undefined) {
        if (
          !auditPrisma ||
          typeof auditPrisma.$queryRaw !== "function"
        ) {
          deny();
        }

        const identity = await auditPrisma.$queryRaw`
          SELECT current_user::text AS role
        `;

        if (
          !Array.isArray(identity) ||
          identity.length !== 1 ||
          identity[0].role !== "storvex_be11_audit_login"
        ) {
          deny();
        }

        // Do not persist secrets, payment details or raw request data.
        // Only critical aggregate mismatches can be established from
        // the current counters; age/attempt alerts need row evidence.
        const mismatch = alerts.find(
          (item) => item.code === "BE11_RECONCILIATION_MISMATCH"
        );

        const written = await auditPrisma.$queryRaw`
          SELECT public."marketplaceBE11AppendOperationalEvidence"(
            ${randomUUID()},
            ${tenantId},
            ${trustedAuthorization.actorReference},
            ${user.sessionId},
            ${user.tokenId},
            ${"report"},
            ${"BE11_REPORT_READ"},
            ${mismatch ? randomUUID() : null},
            ${mismatch ? mismatch.code : null},
            ${mismatch ? mismatch.severity : null}
          )
        `;

        // PostgreSQL void functions return one row containing NULL.
        // Reject unexpected database responses.
        if (
          !Array.isArray(written) ||
          written.length !== 1 ||
          written[0]?.marketplaceBE11AppendOperationalEvidence !== null ||
          !Object.prototype.hasOwnProperty.call(
            written[0],
            "marketplaceBE11AppendOperationalEvidence"
          )
        ) {
          deny();
        }
      }

      return Object.freeze({
        ...counts,
        alerts,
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
