"use strict";
// This is mounted through the existing public marketplace API but uses the
// separate account-session + fresh business membership authentication chain.
// It MUST NEVER be protected solely by the public marketplace customer cookie.
const express = require("express");
const prisma = require("../../config/database");
const { createBusinessAccessGuard } = require("../auth/businessAccess.guard");
const { createAccountSignupSessionService } = require("../auth/accountSignupSession.service");
const { requireMarketplaceFinancialOwner } = require("./marketplaceFinancialOwnerGuard");
const { createPostDisputeTransition } = require("./marketplaceWeb04OperatorTransition");
const { createGetOwnerDispute } = require("./marketplaceWeb04OwnerDisputeRead");
const { getWeb04RestrictedDb } = require("./marketplaceWeb04RestrictedDb");

function createRouter({ db = prisma, sessions = createAccountSignupSessionService({ prisma: db }) } = {}) {
  const router = express.Router();
  router.get("/tenants/:tenantId/orders/:orderId/dispute",
    createBusinessAccessGuard({ prisma: db, accountSessions: sessions }),
    requireMarketplaceFinancialOwner,
    createGetOwnerDispute({ db: getWeb04RestrictedDb() }));
  router.post("/tenants/:tenantId/disputes/:caseId/status",
    express.json({ limit: "2kb" }),
    createBusinessAccessGuard({ prisma: db, accountSessions: sessions }),
    requireMarketplaceFinancialOwner,
    createPostDisputeTransition({ db: getWeb04RestrictedDb() }));
  return router;
}
module.exports = Object.freeze({ createRouter });
