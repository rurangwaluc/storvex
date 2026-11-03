"use strict";

const express = require("express");
const authenticate = require("../../middlewares/authenticate");
const requireTenant = require("../../middlewares/requireTenant");
const requireRole = require("../../middlewares/requireRole");
const prisma = require("../../config/database");
const { PrismaClient } = require("@prisma/client");

let operationalAuditClient;

function getOperationalAuditClient() {
  const url = process.env.STORVEX_BE11_AUDIT_DATABASE_URL;

  if (
    typeof url !== "string" ||
    !/^postgres(?:ql)?:\/\//.test(url) ||
    !process.env.DATABASE_URL ||
    url === process.env.DATABASE_URL ||
    url === process.env.STORVEX_BE11_REPORT_DATABASE_URL
  ) {
    throw new Error("BE11_AUDIT_CONNECTION_UNAVAILABLE");
  }

  if (!operationalAuditClient) {
    operationalAuditClient = new PrismaClient({
      datasources: { db: { url } },
    });
  }

  return operationalAuditClient;
}

let reportingClient;

function getReportingClient() {
  const url = process.env.STORVEX_BE11_REPORT_DATABASE_URL;

  if (
    typeof url !== "string" ||
    !url.startsWith("postgresql://") &&
    !url.startsWith("postgres://") ||
    !process.env.DATABASE_URL ||
    url === process.env.DATABASE_URL
  ) {
    throw new Error("BE11_REPORT_CONNECTION_UNAVAILABLE");
  }

  if (!reportingClient) {
    reportingClient = new PrismaClient({
      datasources: {
        db: { url },
      },
    });
  }

  return reportingClient;
}

const {
  readOperationalSnapshot,
} = require("./marketplaceBE11ReportingPipeline");

const router = express.Router();

const DISABLED_FINANCE = Object.freeze({
  financialOperationsEnabled: false,
  payoutEnabled: false,
  collectionEnabled: false,
  postingEnabled: false,
  providerTransfersEnabled: false,
});

router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  return next();
});

router.use(authenticate, requireTenant, requireRole("OWNER"));

router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");

  if (
    req.user?.isOwner !== true ||
    req.user?.normalizedRole !== "OWNER" ||
    req.user?.platform === true ||
    !req.user?.tenantId ||
    !req.user?.id
  ) {
    return res.status(403).json({
      code: "BE11_ACCESS_DENIED",
    });
  }

  return next();
});

router.get("/report", (req, res) => {
  // Server-only feature gate; never accept activation from the
  // URL, request body, headers or an authenticated user's claims.
  if (process.env.STORVEX_BE11_REPORTING_ENABLED !== "true") {
    return res.status(503).json({
      code: "BE11_REPORT_NOT_ENABLED",
    });
  }

  // Authentication, tenant ownership and the current session
  // are enforced before and inside the reporting transaction.
  return protectedReportingImplementation(req, res);
});

async function protectedReportingImplementation(req, res) {
  try {
    const result = await readOperationalSnapshot({
      user: req.user,
      prisma,
      reportPrisma: getReportingClient(),
      auditPrisma: getOperationalAuditClient(),
    });

    return res.status(200).json(result);
  } catch (_) {
    return res.status(503).json({
      code: "BE11_REPORT_UNAVAILABLE",
    });
  }
}


// Non-financial recovery review uses its own restricted login.
// This client cannot be replaced with the main DB, reporting or audit
// connection. Configuration is server-side only.
let recoveryClient;

function getRecoveryClient() {
  const url = process.env.STORVEX_BE11_RECOVERY_DATABASE_URL;

  if (
    typeof url !== "string" ||
    !/^postgres(?:ql)?:\/\//.test(url) ||
    !process.env.DATABASE_URL ||
    [
      process.env.DATABASE_URL,
      process.env.STORVEX_BE11_REPORT_DATABASE_URL,
      process.env.STORVEX_BE11_AUDIT_DATABASE_URL,
    ].includes(url)
  ) {
    throw new Error("BE11_RECOVERY_CONNECTION_UNAVAILABLE");
  }

  if (!recoveryClient) {
    recoveryClient = new PrismaClient({
      datasources: { db: { url } },
    });
  }

  return recoveryClient;
}

const {
  withLockedReportingAuthorization,
} = require("./marketplaceBE11ReportingAuthorization");

const IDENTIFIER = /^[A-Za-z0-9_-]{1,100}$/;
const REASON = /^[A-Z_]{3,64}$/;

function strictBody(body, fields) {
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).length !== fields.length ||
    fields.some(field => !Object.prototype.hasOwnProperty.call(body, field))
  ) {
    return false;
  }

  return fields.every(field =>
    typeof body[field] === "string" &&
    (field === "reasonCode" ? REASON : IDENTIFIER).test(body[field])
  );
}

const REVIEW_FIELDS = Object.freeze([
  "reservationId", "eventId", "jobId", "kind",
  "decisionId", "reference", "action", "reasonCode",
]);

const CLAIM_FIELDS = Object.freeze([
  "jobId", "claimId", "reference",
]);

const REVIEW_KINDS = new Set([
  "RECONCILIATION_REVIEW", "MANUAL_REVIEW", "RETRY_REVIEW",
]);

const REVIEW_ACTIONS = new Set([
  "ACKNOWLEDGED", "RETRY_REVIEW_REQUESTED",
  "MANUAL_ESCALATION", "RECONCILIATION_REVIEWED",
]);

async function protectedRecovery(req, res, operation) {
  if (process.env.STORVEX_BE11_RECOVERY_ENABLED !== "true") {
    return res.status(503).json({
      code: "BE11_RECOVERY_NOT_ENABLED",
    });
  }

  const body = req.body;

  const valid = operation === "review"
    ? strictBody(body, REVIEW_FIELDS) &&
      REVIEW_KINDS.has(body.kind) &&
      REVIEW_ACTIONS.has(body.action)
    : strictBody(body, CLAIM_FIELDS);

  if (!valid) {
    return res.status(400).json({
      code: "BE11_RECOVERY_INVALID_REQUEST",
    });
  }

  try {
    const client = getRecoveryClient();

    const result = await withLockedReportingAuthorization({
      user: req.user,
      prisma,

      execute: async ({ trustedAuthorization }) => {
        const identity = await client.$queryRaw`
          SELECT current_user::text AS role
        `;

        if (
          !Array.isArray(identity) ||
          identity.length !== 1 ||
          identity[0].role !== "storvex_be11_recovery_login"
        ) {
          throw new Error("BE11_RECOVERY_ROLE_DENIED");
        }

        const tenant = trustedAuthorization.tenantId;
        const actor = trustedAuthorization.actorReference;
        const session = req.user.sessionId;
        const token = req.user.tokenId;

        if (operation === "review") {
          const rows = await client.$queryRaw`
            SELECT *
            FROM public."marketplaceBE11AuthorizedRecordReview"(
              ${tenant},
              ${body.reservationId},
              ${body.eventId},
              ${body.jobId},
              ${body.kind},
              ${body.decisionId},
              ${body.reference},
              ${body.action},
              ${actor},
              ${body.reasonCode},
              ${session},
              ${token}
            )
          `;

          if (
            !Array.isArray(rows) ||
            rows.length !== 1 ||
            !["NEW", "DUPLICATE"].includes(rows[0].disposition) ||
            rows[0].job_id !== body.jobId ||
            rows[0].decision_id !== body.decisionId
          ) {
            throw new Error("BE11_RECOVERY_RESULT_INVALID");
          }

          return {
            disposition: rows[0].disposition,
            jobId: rows[0].job_id,
            decisionId: rows[0].decision_id,
            financialExecutionAuthorized: false,
          };
        }

        const rows = await client.$queryRaw`
          SELECT *
          FROM public."marketplaceBE11AuthorizedClaimReview"(
            ${tenant},
            ${body.jobId},
            ${body.claimId},
            ${body.reference},
            ${actor},
            ${session},
            ${token}
          )
        `;

        if (
          !Array.isArray(rows) ||
          rows.length !== 1 ||
          !["NEW", "DUPLICATE"].includes(rows[0].disposition) ||
          rows[0].claim_id !== body.claimId ||
          !Number.isInteger(rows[0].attempt) ||
          rows[0].attempt < 1 ||
          rows[0].attempt > 3
        ) {
          throw new Error("BE11_RECOVERY_RESULT_INVALID");
        }

        return {
          disposition: rows[0].disposition,
          claimId: rows[0].claim_id,
          attempt: rows[0].attempt,
          financialExecutionAuthorized: false,
        };
      },
    });

    return res.status(200).json(result);
  } catch (_) {
    return res.status(503).json({
      code: "BE11_RECOVERY_UNAVAILABLE",
    });
  }
}

router.post("/recovery/reviews", (req, res) =>
  protectedRecovery(req, res, "review")
);

router.post("/recovery/claims", (req, res) =>
  protectedRecovery(req, res, "claim")
);

// No retry executor, payment posting, settlement or provider transfer.

// No financial queue worker, settlement approval or provider transfer.

module.exports = router;
