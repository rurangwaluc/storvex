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
  assert.match(source, /const tenantId = trustedAuthorization\.tenantId/);
  assert.match(source, /req\.user\?\.platform === true/);
  assert.match(source, /authorizeReporting\(/);
  assert.match(source, /trustedAuthorization/);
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
  assert.match(source, /prisma\.\$queryRaw`/);
  assert.match(source, /marketplaceBE11ReadOperationalCounts/);
  assert.match(source, /BE11_REPORT_UNAVAILABLE/);
  assert.match(source, /financialOperationsEnabled: false/);
  assert.match(source, /providerTransfersEnabled: false/);
  assert.doesNotMatch(source, /router\.post\(/);
  assert.doesNotMatch(source, /\$executeRaw/);
  assert.doesNotMatch(source, /\$queryRawUnsafe/);
});
