const express = require("express");
const router = express.Router();

const authenticate = require("../../middlewares/authenticate");
const requireTenant = require("../../middlewares/requireTenant");
const requireDbPermission = require("../../middlewares/requireDbPermission");
const { requireActiveSubscription } = require("../../middlewares/requireActiveSubscription");
const { PERMISSIONS } = require("../auth/permissions");

const {
  salesSummary,
  expenseSummary,
  repairSummary,
  dashboard,
  dailyClose,
  topSellers,
  dailyClosePdf,
  periodPdf,
  insights,
  productsReport,
  ownerChecksReport,
  financialSummary,
  incomeStatement,
  cashFlowSummary,
  branchPerformance,
} = require("./reports.controller");

// Reports access should follow permission policy, not hardcoded owner-only role checks.
router.use(
  authenticate,
  requireTenant,
  requireActiveSubscription,
  requireDbPermission(PERMISSIONS.REPORTS_VIEW)
);

router.get("/sales-summary", salesSummary);
router.get("/expense-summary", expenseSummary);
router.get("/repair-summary", repairSummary);
router.get("/dashboard", dashboard);
router.get("/daily-close", dailyClose);
router.get("/top-sellers", topSellers);
router.get("/insights", insights);
router.get("/products", productsReport);
router.get("/owner-checks", requireFinancialOwner, ownerChecksReport);

// STORVEX_S04D5C_FINANCIAL_REPORTING
function requireFinancialOwner(req, res, next) {
  if (!req.user?.tenantId ||
      req.user?.isOwner !== true) {
    return res.status(403).json({
      code: "OWNER_FINANCIAL_ACCESS_REQUIRED",
      message: "This financial report is available to the owner."
    });
  }
  return next();
}

router.get("/financial-summary", requireFinancialOwner, financialSummary);
router.get("/income-statement", requireFinancialOwner, incomeStatement);
router.get("/cash-flow", cashFlowSummary);
router.get("/branch-performance", branchPerformance);

router.get("/daily-close.pdf", requireFinancialOwner, dailyClosePdf);
router.get("/period.pdf", requireFinancialOwner, periodPdf);

module.exports = router;