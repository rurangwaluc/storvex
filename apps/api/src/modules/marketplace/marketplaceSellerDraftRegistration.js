"use strict";

const {
  prepareSellerSubaccountDraft
} = require("./marketplaceSellerSubaccountDraftBoundary");

const { createHash } = require("node:crypto");
const {
  readAccountSessionCookie
} = require("../auth/businessAccess.guard");

function createSellerDraftRegistration({
  tenantReader,
  registerDraft,
  enabled = () =>
    process.env.STORVEX_SELLER_DRAFT_REGISTRATION_ENABLED === "true"
} = {}) {
  if (
    typeof tenantReader !== "function" ||
    typeof registerDraft !== "function" ||
    typeof enabled !== "function"
  ) {
    throw new TypeError("SELLER_DRAFT_DEPENDENCIES_REQUIRED");
  }

  return async function postSellerDraft(req, res) {
    res.set("Cache-Control", "no-store");

    if (!enabled()) {
      return res.status(503).json({
        code: "SELLER_DRAFT_REGISTRATION_DISABLED"
      });
    }

    const owner = req.marketplaceFinancialOwner;
    const tenantId = req.params?.tenantId;

    if (
      !owner ||
      typeof tenantId !== "string" ||
      owner.tenantId !== tenantId
    ) {
      return res.status(403).json({
        code: "SELLER_DRAFT_OWNER_REQUIRED"
      });
    }

    const sessionToken = readAccountSessionCookie(req);

    if (!sessionToken) {
      return res.status(401).json({
        code: "SELLER_DRAFT_SESSION_REQUIRED"
      });
    }

    const sessionTokenId = createHash("sha256")
      .update(sessionToken, "utf8")
      .digest("hex");

    if (
      !req.body ||
      typeof req.body !== "object" ||
      Array.isArray(req.body) ||
      Object.keys(req.body).length !== 0
    ) {
      return res.status(400).json({
        code: "SELLER_DRAFT_BODY_INVALID"
      });
    }

    let tenant;
    try {
      tenant = await tenantReader(tenantId);
    } catch {
      return res.status(503).json({
        code: "SELLER_DRAFT_TENANT_UNAVAILABLE"
      });
    }

    try {
      prepareSellerSubaccountDraft({
        owner,
        tenant,
        body: req.body
      });
    } catch {
      return res.status(403).json({
        code: "SELLER_DRAFT_NOT_ELIGIBLE"
      });
    }

    try {
      const result = await registerDraft({
        accountId: owner.accountId,
        membershipId: owner.membershipId,
        tenantId: owner.tenantId,
        sessionTokenId
      });

      if (
        result?.tenantId !== owner.tenantId ||
        result?.status !== "DRAFT" ||
        result?.reviewOnly !== true ||
        result?.financialOperationsEnabled !== false
      ) {
        throw new Error("SELLER_DRAFT_RESPONSE_INVALID");
      }

      return res.status(result.created ? 201 : 200).json({
        id: result.id,
        status: "DRAFT",
        created: result.created === true,
        reviewOnly: true
      });
    } catch {
      return res.status(503).json({
        code: "SELLER_DRAFT_REGISTRATION_UNAVAILABLE"
      });
    }
  };
}

module.exports = Object.freeze({
  createSellerDraftRegistration
});
