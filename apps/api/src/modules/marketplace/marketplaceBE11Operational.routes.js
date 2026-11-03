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

// Recovery claims remain unmounted.
// No financial queue worker, settlement approval or provider transfer.

module.exports = router;
