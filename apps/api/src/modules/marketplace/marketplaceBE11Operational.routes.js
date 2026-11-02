"use strict";

const express = require("express");
const authenticate = require("../../middlewares/authenticate");
const requireTenant = require("../../middlewares/requireTenant");
const requireRole = require("../../middlewares/requireRole");
const prisma = require("../../config/database");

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

router.get("/report", async (req, res) => {
  // Explicitly disabled until the reporting connection,
  // session-revocation concurrency and protected schema
  // have passed integrated runtime acceptance.
  res.set("Cache-Control", "no-store");
  return res.status(503).json({
    code: "BE11_REPORT_NOT_ENABLED",
  });
});

async function protectedReportingImplementation(req, res) {
  try {
    const result = await readOperationalSnapshot({
      user: req.user,
      prisma,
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
