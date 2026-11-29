"use strict";
const express = require("express");
const { PrismaClient } = require("@prisma/client");
const { requirePlatformAuth, requirePlatformRole } =
  require("../platform/platform.auth.middleware");
const { requireMarketplaceCommissionApprovalOwner } =
  require("./marketplaceCommissionApprovalAccess");
const { createWeb05ApprovalHandler } =
  require("./marketplaceCommissionApprovalWeb05Handler");

const router = express.Router();

function makeProvider() {
  const restricted = process.env.STORVEX_COMMISSION_APPROVAL_DATABASE_URL;
  const normal = process.env.DIRECT_URL || process.env.DATABASE_URL;

  if (!restricted || !normal || restricted === normal)
    throw new Error("APPROVAL_DB_NOT_DEDICATED");

  const url = new URL(restricted);
  if (
    url.username !== "storvex_marketplace_approval_http" ||
    !["localhost", "127.0.0.1"].includes(url.hostname) ||
    url.pathname !== "/storvex_local"
  ) throw new Error("APPROVAL_DB_IDENTITY_INVALID");

  return new PrismaClient({
    datasources: { db: { url: restricted } }
  });
}

router.post(
  "/:policyId/approve",
  requirePlatformAuth,
  requirePlatformRole("PLATFORM_OWNER"),
  requireMarketplaceCommissionApprovalOwner,
  createWeb05ApprovalHandler({ makeProvider })
);

const { createSellerFeeApprovalHandler } = require("./marketplaceSellerFeeApprovalWeb05Handler");
router.post(
  "/:policyId/approve-seller-fee",
  requirePlatformAuth,
  requirePlatformRole("PLATFORM_OWNER"),
  requireMarketplaceCommissionApprovalOwner,
  createSellerFeeApprovalHandler({ makeProvider })
);

// Dedicated successor route; independent opt-in feature gate remains disabled by default.
const {createSuccessor3PctApprovalHandler} = require("./marketplaceSuccessor3PctApprovalHandler");
router.post(
  "/:policyId/approve-3-percent",
  requirePlatformAuth,
  requirePlatformRole("PLATFORM_OWNER"),
  requireMarketplaceCommissionApprovalOwner,
  createSuccessor3PctApprovalHandler({makeProvider})
);


// Protected 3% seller-fee approval for the test tenant.
// Separate feature gate; original 5% handler remains unchanged.

function makeSellerFee3PctProvider() {
  const env=process.env;

  if(env.STORVEX_M6_SELLER_FEE_APPROVAL_TEST_ENABLED!=="true")
    return makeProvider();

  if(
    env.NODE_ENV!=="development" ||
    env.STORVEX_MARKETPLACE_FLW_SANDBOX!=="true" ||
    env.FLUTTERWAVE_LIVE_ENABLED!=="false" ||
    env.STORVEX_MARKETPLACE_FLW_LIVE_ENABLED!=="false" ||
    env.STORVEX_M6_LIVE_PILOT_ENABLED!=="false"
  ) throw new Error("M6_APPROVAL_TEST_ONLY");

  const restricted=new URL(
    env.STORVEX_M6_APPROVAL_DATABASE_URL
  );

  const normal=new URL(env.DATABASE_URL);

  const db="/storvex_m6_genuine_test_20261125_273de3";

  if(
    restricted.username!=="storvex_marketplace_approval_http" ||
    !restricted.password ||
    !["postgres:","postgresql:"].includes(restricted.protocol) ||
    !["localhost","127.0.0.1"].includes(restricted.hostname) ||
    restricted.pathname!==db ||
    normal.pathname!==db ||
    !["localhost","127.0.0.1"].includes(normal.hostname) ||
    (normal.port||"5432")!==(restricted.port||"5432") ||
    normal.username===restricted.username
  ) throw new Error("M6_APPROVAL_DATABASE_SCOPE_DENIED");

  return new PrismaClient({
    datasources:{db:{url:restricted.toString()}}
  });
}

const {createAuthority: createM6SellerFeeAuthority} =
  require("./marketplaceM6SellerFeeApprovalAuthority");

const { createSellerFee3PctApprovalHandler } =
  require("./marketplaceSellerFee3PctApprovalWeb05Handler");

router.post(
  "/:policyId/approve-3-percent-seller-fee",
  requirePlatformAuth,
  requirePlatformRole("PLATFORM_OWNER"),
  createM6SellerFeeAuthority(),
  requireMarketplaceCommissionApprovalOwner,
  createSellerFee3PctApprovalHandler({ makeProvider: makeSellerFee3PctProvider })
);

// STORVEX centrally governed Rwanda/RWF 3% standard (disabled by default).
const { createPlatform3PctApprovalHandler } =
  require("./marketplacePlatform3PctApprovalHandler");
router.post(
  "/:policyId/approve-platform-default-3-percent",
  requirePlatformAuth,
  requirePlatformRole("PLATFORM_OWNER"),
  requireMarketplaceCommissionApprovalOwner,
  createPlatform3PctApprovalHandler({ makeProvider })
);

// M3 isolated TEST-only, owner-confirmed provenance reconciliation.
const {createHandler: createM3ProvenanceReconciliationHandler} =
  require("./marketplaceM3ProvenanceReconciliationHandler");
router.post(
  "/:policyId/m3-reconcile-provenance-and-approve-seller-fee",
  requirePlatformAuth,
  requirePlatformRole("PLATFORM_OWNER"),
  requireMarketplaceCommissionApprovalOwner,
  createM3ProvenanceReconciliationHandler()
);


// M6: Separate read-only recorded accounting.
const {readPlatformRecordedCommissions} =
  require("./marketplaceM6PlatformRecordedCommission");

router.get(
  "/recorded-summary",
  requirePlatformAuth,
  requirePlatformRole("PLATFORM_OWNER"),
  readPlatformRecordedCommissions
);

module.exports = router;

