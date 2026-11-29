"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../src");
const market = path.join(root, "modules/marketplace");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");
const app = read("app.js");
const operational = read("modules/marketplace/marketplaceBE11Operational.routes.js");
const publicRoutes = read("modules/marketplace/marketplace.public.routes.js");
const authorization = read("modules/marketplace/marketplaceBE11ReportingAuthorization.js");
const reporting = read("modules/marketplace/marketplaceBE11ReportingPipeline.js");
const reviewSQL = read("modules/marketplace/marketplaceBE11OperationalIntegration.sql");
const recoverySQL = read("modules/marketplace/marketplaceBE11ProtectedOperations.sql");
const restrictedReporting = read("modules/marketplace/marketplaceBE11RestrictedReporting.sql");
const evidenceSQL = read("modules/marketplace/marketplaceBE11PersistentOperations.sql");

function routes(source) {
  return [...source.matchAll(/router\.(get|post|patch|put|delete)\(\s*["']([^"']+)["']/g)]
    .map(([, method, url]) => `${method.toUpperCase()} ${url}`).sort();
}

function assertExactly(actual, expected) {
  assert.deepEqual(actual, expected.slice().sort());
}

test("BE12: mounted API keeps financial approval on protected Platform surface", () => {
  assert.match(app, /app\.use\("\/api\/marketplace", marketplacePublicRoutes\)/);
  assert.match(app, /app\.use\("\/api\/marketplace-operations", marketplaceOperationalRoutes\)/);
  assert.match(app, /\/api\/platform\/marketplace\/commission-policies/);
  assert.doesNotMatch(app, /marketplaceBE08ProtectedIntegrationDraft/);
  assert.doesNotMatch(app, /marketplaceVerifiedPostingExecutor/);
  assert.doesNotMatch(app, /marketplaceBE09TrustedVerificationWorker/);
});

test("BE12: exact operational HTTP contract; no unexpected financial endpoint", () => {
  assertExactly(routes(operational), [
    "GET /report",
    "POST /recovery/reviews",
    "POST /recovery/claims",
  ]);
  assert.doesNotMatch(operational, /\b(?:router|app)\.(?:put|patch|delete)\(/);
});

test("BE12: public marketplace remains distinct from financial APIs", () => {
  const observed = routes(publicRoutes);
  for (const required of [
    "GET /markets", "GET /catalogue", "GET /stores", "GET /products",
    "POST /customer/register", "POST /customer/login",
    "GET /customer/me", "GET /customer/orders", "POST /requests",
  ]) assert.ok(observed.includes(required), `Missing public contract: ${required}`);
  assert.ok(observed.length >= 15, "Unexpected removal of public marketplace routes");
  for (const endpoint of observed) {
    if (endpoint !== "POST /customer/orders/:orderId/payments/test-checkout") {
      assert.doesNotMatch(endpoint, /(?:checkout|capture|payout|settlement|commission-approval|chargeback|ledger-post|refund-execute)/i);
    }
  }
  assert.match(publicRoutes, /authenticateMarketplaceCustomer/);
  assert.match(publicRoutes, /optionallyAuthenticateMarketplaceCustomer/);
});

test("BE12: only tenant Owner may enter operational router", () => {
  assert.match(operational, /router\.use\(authenticate, requireTenant, requireRole\("OWNER"\)\)/);
  assert.match(operational, /req\.user\?\.isOwner !== true/);
  assert.match(operational, /req\.user\?\.normalizedRole !== "OWNER"/);
  assert.match(operational, /req\.user\?\.platform === true/);
  assert.match(operational, /BE11_ACCESS_DENIED/);
  assert.match(authorization, /role: "TENANT_OWNER"/);
  assert.match(authorization, /withLockedReportingAuthorization/);
  assert.match(authorization, /FOR SHARE OF u, s, t/);
  for (const fragment of [
    /session\.isRevoked !== false/, /account\.role !== "OWNER"/,
    /tenant\.status !== "ACTIVE"/, /session\.expiresAt\.getTime\(\) <= Date\.now\(\)/,
  ]) assert.match(authorization, fragment);
});

test("BE12: reporting and recovery have independent disabled-by-default server gates", () => {
  assert.match(operational, /process\.env\.STORVEX_BE11_REPORTING_ENABLED !== "true"/);
  assert.match(operational, /process\.env\.STORVEX_BE11_RECOVERY_ENABLED !== "true"/);
  assert.match(operational, /BE11_REPORT_NOT_ENABLED/);
  assert.match(operational, /BE11_RECOVERY_NOT_ENABLED/);
  assert.doesNotMatch(operational, /req\.(?:body|query|headers)\.(?:enabled|activate|financialOperationsEnabled)/);
});

test("BE12: independent restricted audit/report/recovery clients enforced", () => {
  for (const text of [
    "STORVEX_BE11_REPORT_DATABASE_URL", "STORVEX_BE11_AUDIT_DATABASE_URL",
    "STORVEX_BE11_RECOVERY_DATABASE_URL",
    "storvex_be11_recovery_login", "BE11_RECOVERY_ROLE_DENIED",
  ]) assert.ok(operational.includes(text), `Missing restricted boundary: ${text}`);
  assert.match(reporting, /storvex_be11_report_login/);
  assert.match(operational, /auditPrisma: getOperationalAuditClient\(\)/);
  assert.match(operational, /reportPrisma: getReportingClient\(\)/);
  assert.match(operational, /withLockedReportingAuthorization\(/);
  assert.doesNotMatch(operational, /\$executeRaw|\$queryRawUnsafe/);
});

test("BE12: recovery request validation and opaque failure responses", () => {
  assert.match(operational, /Object\.keys\(body\)\.length !== fields\.length/);
  assert.match(operational, /REVIEW_KINDS\.has\(body\.kind\)/);
  assert.match(operational, /REVIEW_ACTIONS\.has\(body\.action\)/);
  assert.match(operational, /BE11_RECOVERY_INVALID_REQUEST/);
  assert.match(operational, /BE11_RECOVERY_UNAVAILABLE/);
  assert.match(operational, /financialExecutionAuthorized: false/g);
  assert.doesNotMatch(operational, /res\.status\([^)]*\)\.json\([^)]*(?:\.message|stack|error\.toString)/);
});

test("BE12: database revalidates Owner/session and prevents public recovery function execution", () => {
  for (const name of [
    "marketplaceBE11AuthorizedRecordReview", "marketplaceBE11AuthorizedClaimReview",
  ]) assert.ok(reviewSQL.includes(name));
  assert.match(reviewSQL, /u\.role::text='OWNER'/);
  assert.match(reviewSQL, /sess\."isRevoked"=false/);
  assert.match(reviewSQL, /sess\."expiresAt">transaction_timestamp\(\)/);
  assert.match(reviewSQL, /tenant\.status::text='ACTIVE'/);
  assert.match(reviewSQL, /BE11_RECOVERY_AUTHORIZATION_DENIED/);
  for (const name of [
    "marketplaceBE11RecordRecoveryReview", "marketplaceBE11ClaimReview",
  ]) assert.match(reviewSQL + "\n" + recoverySQL, new RegExp(`REVOKE ALL ON FUNCTION public\\."${name}"`));
  assert.match(reviewSQL, /REVOKE ALL ON FUNCTION\s+public\."marketplaceBE11AuthorizedRecordReview"/);
  assert.match(reviewSQL, /REVOKE ALL ON FUNCTION\s+public\."marketplaceBE11AuthorizedClaimReview"/);
  assert.doesNotMatch(reviewSQL, /GRANT EXECUTE ON FUNCTION[\s\S]*?TO (?:PUBLIC|storvex_user)\b/i);
});

test("BE12: recovery is immutable, tenant-scoped and duplicate-safe", () => {
  assert.match(recoverySQL, /be11_job_immutable/);
  assert.match(recoverySQL, /be11_decision_immutable/);
  assert.match(reviewSQL, /be11_claim_immutable/);
  assert.match(recoverySQL, /FORCE ROW LEVEL SECURITY/g);
  assert.match(reviewSQL, /FORCE ROW LEVEL SECURITY/g);
  assert.match(reviewSQL, /BE11_CLAIM_ACTIVE_LEASE/);
  assert.match(reviewSQL, /BE11_REVIEW_ATTEMPTS_EXHAUSTED/);
  assert.match(recoverySQL, /BE11_DECISION_CONFLICT/);
  assert.match(recoverySQL, /DUPLICATE/);
});

test("BE12: reporting and operator evidence remain read-only/append-only", () => {
  assert.match(restrictedReporting, /NOLOGIN/);
  assert.match(restrictedReporting, /NOBYPASSRLS/);
  assert.match(restrictedReporting, /marketplaceBE11ReadOperationalCounts/);
  assert.match(evidenceSQL, /be11_operational_audit_immutable/);
  assert.match(evidenceSQL, /be11_operational_alert_immutable/);
  assert.match(evidenceSQL, /BE11_EVIDENCE_ACTOR_DENIED/);
  assert.doesNotMatch(evidenceSQL, /GRANT EXECUTE ON FUNCTION[\s\S]*?TO PUBLIC/i);
});

test("BE12: backend-local acceptance cannot approve financial activation", () => {
  assert.match(operational, /financialOperationsEnabled: false/);
  assert.match(operational, /payoutEnabled: false/);
  assert.match(operational, /providerTransfersEnabled: false/);
  assert.match(operational, /financialExecutionAuthorized: false/);
  assert.match(app, /\/api\/platform\/marketplace\/commission-policies/);
  assert.doesNotMatch(app, /app\.use\([^\n]*(?:marketplaceVerifiedPosting|marketplaceBE09)/);
  assert.doesNotMatch(operational, /(?:provider\.charge|provider\.transfer|flutterwave\.transfer|settlement\.execute)/);
});
