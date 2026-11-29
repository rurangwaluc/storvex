"use strict";
/* WEB-05 guarded read endpoint: deliberately cannot release monetary figures.
 * The restricted SQL function, provider provenance, account registry,
 * reconciliation and transfer attestation are not yet accepted. Maintain
 * this release gate even when the underlying service is configured.
 */
const { readAccountSessionCookie } = require("../auth/businessAccess.guard");
const { readWeb05SellerFinancialForOwner } = require("./marketplaceWeb05SellerFinancialService");
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const TOKEN = /^[a-f0-9]{64}$/;
const FINANCIAL_EVIDENCE_RELEASE_ACCEPTED = false;
const { recordedAccountingEnabled } =
  require("./marketplaceWeb05SellerFinancialBoundary");

function createGetSellerFinancialSummary({ read = readWeb05SellerFinancialForOwner } = {}) {
  return async function getSellerFinancialSummary(req, res) {
    res.set("Cache-Control", "no-store");
    res.set("Pragma", "no-cache");
    res.set("X-Content-Type-Options", "nosniff");
    const owner = req?.marketplaceFinancialOwner;
    const orderId = req?.params?.orderId;
    const sessionToken = readAccountSessionCookie(req);
    if (!owner || ![owner.tenantId, owner.accountId, owner.membershipId, orderId]
      .every(v => typeof v === "string" && ID.test(v)) ||
      typeof sessionToken !== "string" || !TOKEN.test(sessionToken)) {
      return res.status(403).json({code:"MARKETPLACE_FINANCIAL_OWNER_REQUIRED"});
    }
    // The route is useful for testing authentication integration, but may
    // not call SQL or expose financial amounts until evidence acceptance.
    // Independently gated recorded-accounting response.
    // The settlement release gate below remains unchanged.
    if (recordedAccountingEnabled()) {
      try {
        const result = await read({
          owner,
          sessionToken,
          requestId:orderId
        });

        if (result?.accountingRecorded !== true ||
            result?.verified !== false ||
            result?.orderId !== orderId ||
            result?.settlementStatus !== "PENDING" ||
            result?.settlementReconciled !== false ||
            result?.financialReleaseAuthorized !== false ||
            result?.payoutAuthorized !== false ||
            result?.canRequestPayout !== false ||
            result?.canApproveSettlement !== false) {
          return res.status(503).json({
            code:"SELLER_FINANCIAL_EVIDENCE_NOT_AVAILABLE"
          });
        }

        return res.status(200).json(result);
      } catch {
        return res.status(503).json({
          code:"SELLER_FINANCIAL_EVIDENCE_NOT_AVAILABLE"
        });
      }
    }

    if (!FINANCIAL_EVIDENCE_RELEASE_ACCEPTED) {
      return res.status(503).json({
        code: "SELLER_FINANCIAL_EVIDENCE_NOT_AVAILABLE",
        verified:false, storvexFee:null, netPayable:null,
        settlementAmount:null, settlementStatus:"NOT_AVAILABLE",
        canRequestPayout:false, canApproveSettlement:false,
      });
    }
    // Unreachable while financial evidence release is unapproved.
    try {
      const result = await read({owner, sessionToken, requestId:orderId});
      if (result?.verified !== true) return res.status(503).json({code:"SELLER_FINANCIAL_EVIDENCE_NOT_AVAILABLE"});
      return res.status(200).json(result);
    } catch {
      return res.status(503).json({code:"SELLER_FINANCIAL_EVIDENCE_NOT_AVAILABLE"});
    }
  };
}
module.exports = Object.freeze({createGetSellerFinancialSummary});
