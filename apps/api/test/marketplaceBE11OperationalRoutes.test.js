"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(
  path.join(__dirname, "../src/modules/marketplace/marketplaceBE11Operational.routes.js"),
  "utf8"
);

const app = fs.readFileSync(
  path.join(__dirname, "../src/app.js"),
  "utf8"
);

test("operational reporting uses existing authenticated owner middleware", () => {
  assert.match(
    source,
    /router\.use\(authenticate, requireTenant, requireRole\("OWNER"\)\)/
  );
  assert.match(source, /readOperationalSnapshot\(/);
  assert.match(source, /req\.user\?\.platform === true/);
  assert.match(source, /readOperationalSnapshot\(/);
  assert.match(source, /user: req\.user/);
  assert.match(
    fs.readFileSync(
      path.join(__dirname, "../src/modules/marketplace/marketplaceBE11ReportingAuthorization.js"),
      "utf8"
    ),
    /role: "TENANT_OWNER"/
  );
  assert.match(app, /app\.use\("\/api\/marketplace-operations"/);
});

test("protected reporting stays parameterized and unavailable on failure", () => {
  assert.match(source, /readOperationalSnapshot\(/);
  assert.match(source, /BE11_REPORT_NOT_ENABLED/);
  assert.match(source, /BE11_REPORT_UNAVAILABLE/);
  assert.match(source, /financialOperationsEnabled: false/);
  assert.match(source, /providerTransfersEnabled: false/);

  // Recovery POST routes are allowed only for non-financial
  // Owner review and claim operations.
  const be11ApprovedPostPaths = [
    ...source.matchAll(/router\.post\(\s*"([^"]+)"/g),
  ].map(match => match[1]).sort();

  assert.deepEqual(be11ApprovedPostPaths, [
    "/recovery/claims",
    "/recovery/reviews",
  ]);

  assert.match(
    source,
    /process\.env\.STORVEX_BE11_RECOVERY_ENABLED !== "true"/
  );

  assert.match(
    source,
    /withLockedReportingAuthorization/
  );

  assert.match(
    source,
    /storvex_be11_recovery_login/
  );

  assert.match(
    source,
    /financialExecutionAuthorized: false/
  );
  assert.doesNotMatch(source, /\$executeRaw/);
  assert.doesNotMatch(source, /\$queryRawUnsafe/);
});
