"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = relative =>
  fs.readFileSync(
    path.resolve("apps/api/src", relative),
    "utf8"
  );

const middleware = source(
  "modules/platform/platform.auth.middleware.js"
);

const activeRoutes = [
  "modules/platform/platform.auth.routes.js",
  "modules/platform/platform.users.routes.js",
  "modules/platform/platform.tenants.routes.js",
  "modules/platform/platform.billing.routes.js",
  "modules/platform/platform.audit.routes.js",
  "modules/platform/platform.support.routes.js",
  "modules/supportTickets/platformSupportTickets.routes.js",
  "modules/supportTickets/platformSupportAttachments.routes.js",
];

test("RS256 verification does not depend on a legacy secret", () => {
  const start = middleware.indexOf(
    "async function requirePlatformAuth("
  );

  const end = middleware.indexOf(
    "function requirePlatformRole(",
    start
  );

  assert.ok(start >= 0 && end > start);

  const guard = middleware.slice(start, end);

  const migration = guard.indexOf("if (verifier)");
  const legacy = guard.indexOf("const secret = getPlatformJwtSecret()");

  assert.ok(migration >= 0);
  assert.ok(legacy > migration);
  assert.match(
    guard,
    /verifier\.verify\(token\)/
  );
  assert.match(
    guard,
    /algorithms:\s*\["HS256"\]/
  );
});

test("active Platform routes use the canonical authentication guard", () => {
  for (const file of activeRoutes) {
    const content = source(file);

    assert.match(
      content,
      /requirePlatformAuth/,
      `Authentication guard missing: ${file}`
    );

    assert.match(
      content,
      /platform\.auth\.middleware/,
      `Canonical middleware import missing: ${file}`
    );
  }
});

test("Platform login and me routes retain authentication contract", () => {
  const routes = source(
    "modules/platform/platform.auth.routes.js"
  );

  assert.match(
    routes,
    /router\.post\("\/login",[\s\S]*?controller\.platformLogin/
  );

  assert.match(
    routes,
    /router\.get\("\/me",\s*requirePlatformAuth,\s*controller\.platformMe\)/
  );
});

test("owner-only administration remains protected", () => {
  const users = source(
    "modules/platform/platform.users.routes.js"
  );

  assert.match(
    users,
    /requirePlatformRole\("PLATFORM_OWNER"\)/
  );

  assert.match(
    users,
    /controller\.updatePlatformUserRole/
  );

  assert.match(
    users,
    /controller\.updatePlatformUserStatus/
  );
});

test("commission approval is mounted only on the protected Platform surface", () => {
  const app = source("app.js");

  assert.match(
    app,
    /app\.use\("\/api\/platform\/marketplace\/commission-policies", marketplaceCommissionApprovalRoutes\)/
  );
});
