"use strict";

/*
 * Marketplace commission approval access boundary.
 *
 * Mount ONLY after requirePlatformAuth and
 * requirePlatformRole("PLATFORM_OWNER").
 *
 * This guard checks the trusted platform identity attached
 * by that middleware. It does NOT independently authenticate
 * a request or grant database approval permission.
 *
 * The eventual approval transaction must independently lock
 * and revalidate the active PLATFORM_OWNER in PostgreSQL.
 */

const ID = /^[A-Za-z0-9_-]{1,128}$/;

function validId(value) {
  return typeof value === "string" && ID.test(value);
}

function reject(res, status, code) {
  res.set("Cache-Control", "no-store");
  return res.status(status).json({ code });
}

function requireMarketplaceCommissionApprovalOwner(req, res, next) {
  res.set("Cache-Control", "no-store");

  const actor = req?.platformUser;

  if (!actor || typeof actor !== "object") {
    return reject(
      res, 401, "MARKETPLACE_COMMISSION_PLATFORM_AUTH_REQUIRED"
    );
  }

  if (
    !validId(actor.id) ||
    actor.role !== "PLATFORM_OWNER" ||
    actor.isActive !== true
  ) {
    return reject(
      res, 403, "MARKETPLACE_COMMISSION_PLATFORM_OWNER_REQUIRED"
    );
  }

  const body = req?.body;

  if (
    body &&
    typeof body === "object" &&
    Object.hasOwn(body, "approvedByPlatformUserId")
  ) {
    return reject(
      res, 403, "MARKETPLACE_COMMISSION_APPROVER_NOT_CLIENT_CONTROLLED"
    );
  }

  req.marketplaceCommissionApprovalActor = Object.freeze({
    platformUserId: actor.id,
    role: "PLATFORM_OWNER",
    transactionRevalidationRequired: true,
    approvalAuthorized: false,
  });

  return next();
}

module.exports = Object.freeze({
  requireMarketplaceCommissionApprovalOwner,
});
