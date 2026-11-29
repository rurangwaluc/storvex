require("dotenv").config();

const express = require("express");
const cors = require("cors");
const {
  corsOptions,
  isCorsOriginAllowed,
  shouldExposeAuthTest,
} = require("./config/cors");

const requestMetrics = require("./middlewares/requestMetrics");
const {
  redisStatus,
} = require("./lib/cache/redisClient");

const authenticate = require("./middlewares/authenticate");
const requireTenant = require("./middlewares/requireTenant");
const requireRole = require("./middlewares/requireRole");
const {
  requireActiveSubscription,
} = require("./middlewares/requireActiveSubscription");

const authRoutes = require("./modules/auth/auth.routes");
const permissionsRoutes = require("./modules/auth/permissions.routes");

const userRoutes = require("./modules/users/users.routes");
const tenantRoutes = require("./modules/tenants/tenants.routes");
const posRoutes = require("./modules/pos/pos.routes");
const cashDrawerRouter = require("./modules/cashDrawer/cashDrawer.routes");
const storeRoutes = require("./modules/store/store.routes");
const branchesRoutes = require("./modules/branches/branches.routes");

const repairRoutes = require("./modules/repairs/repairs.routes");
const inventoryRoutes = require("./modules/inventory/inventory.routes");
const customerRoutes = require("./modules/customers/customers.routes");
const reportRoutes = require("./modules/reports/reports.routes");
const interstoreRoutes = require("./modules/interStore/interStore.routes");

const supplierRoutes = require("./modules/suppliers/suppliers.routes");
const expenseRoutes = require("./modules/expenses/expenses.routes");
const moneyRoutes = require("./modules/money/money.routes");
const billingRoutes = require("./modules/billing/billing.routes");
const billingWebhook = require("./modules/billing/billing.controller");
const auditRoutes = require("./modules/audit/audit.routes");
const dashboardRoutes = require("./modules/dashboard/dashboard.routes");
const employeeRoutes = require("./modules/employees/employee.routes");

const whatsappRoutes = require("./modules/whatsapp/whatsapp.routes");

const deliveryNotesRoutes = require("./modules/deliveryNotes/deliveryNotes.routes");
const receiptsRoutes = require("./modules/receipts/receipts.routes");
const invoicesRoutes = require("./modules/invoices/invoices.routes");
const proformasRoutes = require("./modules/proformas/proformas.routes");
const warrantiesRoutes = require("./modules/warranties/warranties.routes");

const securityRoutes = require("./modules/settings/security.routes");
const marketplacePublicRoutes = require("./modules/marketplace/marketplace.public.routes");
const marketplaceOperationalRoutes = require("./modules/marketplace/marketplaceBE11Operational.routes");

const platformRoutes = require("./modules/platform/platform.routes");
const platformAuthRoutes = require("./modules/platform/platform.auth.routes");
const marketplaceCommissionApprovalRoutes = require("./modules/marketplace/marketplaceCommissionApproval.routes");
const platformTenantRoutes = require("./modules/platform/platform.tenants.routes");
const platformUsersRoutes = require("./modules/platform/platform.users.routes");
const platformAuditRoutes = require("./modules/platform/platform.audit.routes");
const platformBillingRoutes = require("./modules/platform/platform.billing.routes");
const platformSupportRoutes = require("./modules/platform/platform.support.routes");
const platformSupportAttachmentsRoutes = require("./modules/supportTickets/platformSupportAttachments.routes");

const supportTicketsRoutes = require("./modules/supportTickets/supportTickets.routes");
const platformSupportTicketsRoutes = require("./modules/supportTickets/platformSupportTickets.routes");
const supportAttachmentsRoutes = require("./modules/supportTickets/supportAttachments.routes");



const app = express();

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && !isCorsOriginAllowed(origin)) {
    return res.status(403).json({
      message: "Origin is not allowed",
      code: "CORS_ORIGIN_DENIED",
    });
  }
  return next();
});
app.use(cors(corsOptions()));

// STORVEX_BA07_PROMOTIONAL_UNSUBSCRIBE
app.use(
  '/api/marketplace/promotions/unsubscribe',
  require('./modules/notifications/buyerPromotionalRoutes')
);


// Disabled by default. Enable only when collecting a performance baseline.
app.use(requestMetrics);

/**
 * IMPORTANT
 * Webhook MUST be raw bytes so signature verification uses exact payload.
 * This must run BEFORE global express.json().
 */
app.use("/api/whatsapp/webhook", express.raw({ type: "*/*" }));

// Flutterwave v3 sandbox webhook: raw body before JSON parsing.
// Public route; authenticated by the dedicated provider secret.
app.post(
  "/api/billing/flutterwave/webhook",
  express.raw({ type: "application/json", limit: "64kb" }),
  billingWebhook.receiveFlutterwaveSandboxWebhook
);

// M3: raw Flutterwave TEST webhook must run BEFORE the global JSON parser.
// With no private committed-attempt loader and queue host, it fails closed (503).
app.use(
  "/api/marketplace/payments",
  require("./modules/marketplace/marketplaceM3WebhookRouter").createRouter(),
);

// M6 live-pilot webhook mount point: fails closed until a separately verified host
// is installed by an authorized server bootstrap. Must precede express.json().
app.use("/api/marketplace/payments", require("./modules/marketplace/marketplaceM6LiveRouteMount")
  .createM6LiveRouteMount({ env: process.env, getHost: req => req.app.locals.storvexM6LiveEvidenceHost }));

app.use(express.json());

app.get("/health", (req, res) => {
  const cache = redisStatus();

  res.json({
    status: "OK",
    service: "Storvex API",
    cache: {
      configured: cache.configured,
      connected: cache.connected,
      ready: cache.ready,
    },
  });
});

app.get("/api", authenticate, requireActiveSubscription, (req, res) => {
  res.json({ message: "Storvex API root" });
});

if (shouldExposeAuthTest()) {
  app.get("/api/auth-test", authenticate, (req, res) => {
    res.json({ message: "Authentication successful", user: req.user });
  });
}

// Auth
app.use("/api/auth", authRoutes);
app.use("/api/auth/permissions", permissionsRoutes);

// Platform
// Specific platform routes must be mounted before the broad /api/platform route.
// Otherwise /api/platform can catch /api/platform/users before platformUsersRoutes runs.
app.use("/api/platform/auth", platformAuthRoutes);
app.use("/api/platform/marketplace/commission-policies", marketplaceCommissionApprovalRoutes);
app.use("/api/platform/audit", platformAuditRoutes);
app.use("/api/platform/tenants", platformTenantRoutes);
app.use("/api/platform/users", platformUsersRoutes);
app.use("/api/platform/billing", platformBillingRoutes);
app.use("/api/platform/support", platformSupportRoutes);
app.use("/api/platform/support/tickets", platformSupportTicketsRoutes);
app.use("/api/platform/support/attachments", platformSupportAttachmentsRoutes);
app.use("/api/support/attachments", supportAttachmentsRoutes);
app.use("/api/platform", platformRoutes);

// Public Marketplace discovery
// No authentication or tenant context is required.
app.use("/api/marketplace", marketplacePublicRoutes);
app.use("/api/marketplace-operations", marketplaceOperationalRoutes);

// Tenant / workspace-level modules
app.use("/api/tenants", tenantRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/employees", employeeRoutes);
app.use("/api/audit", auditRoutes);
app.use("/api/expenses", expenseRoutes);
app.use("/api/money", moneyRoutes);
app.use("/api/billing", billingRoutes);
app.use("/api/suppliers", supplierRoutes);
app.use("/api/branches", branchesRoutes);

app.use(
  "/api/support/tickets",
  authenticate,
  requireTenant,
  supportTicketsRoutes
);

// Store module
// Auth + tenant + active subscription at mount level.
// Fine-grained authorization is handled inside store.routes.js.
app.use(
  "/api/store",
  authenticate,
  requireTenant,
  requireActiveSubscription,
  storeRoutes
);

// Cash drawer module
// Auth + tenant + active subscription at mount level.
// Fine-grained authorization is handled inside cashDrawer.routes.js.
app.use(
  "/api/cash-drawer",
  authenticate,
  requireTenant,
  requireActiveSubscription,
  cashDrawerRouter
);

// Documents
app.use("/api/delivery-notes", deliveryNotesRoutes);
app.use("/api/receipts", receiptsRoutes);
app.use("/api/invoices", invoicesRoutes);
app.use("/api/proformas", proformasRoutes);
app.use("/api/warranties", warrantiesRoutes);

// Core business modules
app.use("/api/users", userRoutes);
app.use("/api/pos", posRoutes);
app.use("/api/inventory", inventoryRoutes);
app.use("/api/customers", customerRoutes);
app.use("/api/repairs", repairRoutes);
app.use("/api/reports", reportRoutes);
app.use("/api/interstore", interstoreRoutes);

// WhatsApp webhook (public)
app.use(
  "/api/whatsapp",
  express.json({
    verify: (req, res, buf) => {
      req.rawBody = buf;
    },
  }),
  whatsappRoutes
);


// Settings
app.use("/api/settings/security", securityRoutes);

module.exports = app;
