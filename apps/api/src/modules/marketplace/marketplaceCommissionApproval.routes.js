"use strict";

const express = require("express");

const {
  requirePlatformAuth,
  requirePlatformRole,
} = require("../platform/platform.auth.middleware");

const {
  requireMarketplaceCommissionApprovalOwner,
} = require("./marketplaceCommissionApprovalAccess");

const router = express.Router();

const ID = /^[A-Za-z0-9_-]{1,128}$/;

function unavailable(req, res) {
  res.set("Cache-Control", "no-store");

  const policyId = req.params?.policyId;
  const actor = req.marketplaceCommissionApprovalActor;

  if (
    typeof policyId !== "string" ||
    !ID.test(policyId)
  ) {
    return res.status(400).json({
      code: "MARKETPLACE_COMMISSION_POLICY_ID_INVALID",
    });
  }

  if (
    !actor ||
    actor.role !== "PLATFORM_OWNER" ||
    actor.transactionRevalidationRequired !== true ||
    actor.approvalAuthorized !== false
  ) {
    return res.status(403).json({
      code: "MARKETPLACE_COMMISSION_APPROVAL_DENIED",
    });
  }

  /*
   * Protected database connection and transaction
   * are not yet implemented or activated.
   *
   * No Prisma writes, SQL execution, policy changes,
   * ledger posting or external payment requests.
   */
  return res.status(503).json({
    code: "MARKETPLACE_COMMISSION_APPROVAL_NOT_ENABLED",
  });
}

router.post(
  "/:policyId/approve",
  requirePlatformAuth,
  requirePlatformRole("PLATFORM_OWNER"),
  requireMarketplaceCommissionApprovalOwner,
  unavailable
);

module.exports = router;
