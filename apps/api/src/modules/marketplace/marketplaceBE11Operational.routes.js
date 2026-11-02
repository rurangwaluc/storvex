"use strict";

const express = require("express");
const authenticate = require("../../middlewares/authenticate");
const requireTenant = require("../../middlewares/requireTenant");
const requireRole = require("../../middlewares/requireRole");
const prisma = require("../../config/database");

const {
  report,
} = require("./marketplaceBE11OperationalService");

const {
  authorizeReporting,
} = require("./marketplaceBE11ReportingAuthorization");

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
  try {
    const trustedAuthorization = await authorizeReporting({
      user: req.user,
      prisma,
    });

    const tenantId = trustedAuthorization.tenantId;

    const result = await report({
      trustedAuthorization,
      tenantId,
      config: DISABLED_FINANCE,

      query: async (_sql, parameters) => {
        if (
          parameters?.length !== 1 ||
          parameters[0] !== tenantId
        ) {
          throw new Error("BE11_QUERY_DENIED");
        }

        // Fixed statement; Prisma parameterizes the tenant ID.
        // No application database privileges are added.
        return prisma.$queryRaw`
          SELECT *
          FROM public."marketplaceBE11ReadOperationalCounts"(${tenantId})
        `;
      },
    });

    return res.status(200).json(result);
  } catch (_) {
    // Protected database permission errors fail closed.
    // Never expose SQL, provider data, secrets or tenant details.
    return res.status(503).json({
      code: "BE11_REPORT_UNAVAILABLE",
    });
  }
});

// Recovery claims remain unmounted.
// No financial queue worker, settlement approval or provider transfer.

module.exports = router;
