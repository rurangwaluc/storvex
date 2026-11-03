"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(
  __dirname,
  "../src/modules/marketplace"
);

const sql = fs.readFileSync(
  path.join(root, "marketplaceBE11RestrictedReporting.sql"),
  "utf8"
);

const original = fs.readFileSync(
  path.join(root, "marketplaceBE11OperationalIntegration.sql"),
  "utf8"
);

const route = fs.readFileSync(
  path.join(root, "marketplaceBE11Operational.routes.js"),
  "utf8"
);

test("dedicated reporting role is non-login and cannot bypass RLS", () => {
  assert.match(
    sql,
    /CREATE ROLE storvex_be11_report_reader/
  );
  assert.match(sql, /\bNOLOGIN\b/);
  assert.match(sql, /\bNOSUPERUSER\b/);
  assert.match(sql, /\bNOBYPASSRLS\b/);
  assert.match(sql, /\bNOINHERIT\b/);
});

test("only aggregate reporting function receives EXECUTE", () => {
  const grants = [
    ...sql.matchAll(/GRANT EXECUTE ON FUNCTION\s+([\s\S]*?)\s+TO\s+/gi),
  ];

  assert.equal(grants.length, 1);
  assert.match(
    grants[0][1],
    /marketplaceBE11ReadOperationalCounts/
  );

  assert.doesNotMatch(sql, /GRANT\s+(?:SELECT|INSERT|UPDATE|DELETE)\s+ON\s+(?:TABLE|public\.)/i);
  assert.doesNotMatch(sql, /GRANT\s+storvex_be11_report_reader\s+TO/i);
  assert.doesNotMatch(sql, /GRANT\s+EXECUTE[\s\S]*?\sTO\s+storvex_user/i);
});

test("underlying reporting function is protected by default", () => {
  assert.match(
    original,
    /REVOKE ALL ON FUNCTION public\."marketplaceBE11ReadOperationalCounts"\(text\) FROM PUBLIC/
  );

  assert.match(
    original,
    /SECURITY DEFINER SET search_path=pg_catalog,pg_temp/
  );
});

test("HTTP route uses verified tenant and never exposes claims", () => {
  assert.match(route, /requireRole\("OWNER"\)/);
  assert.match(route, /readOperationalSnapshot\(/);
  assert.match(route, /req\.user\?\.platform === true/);


  // Recovery POST routes are allowed only for non-financial
  // Owner review and claim operations.
  const be11ApprovedPostPaths = [
    ...route.matchAll(/router\.post\(\s*"([^"]+)"/g),
  ].map(match => match[1]).sort();

  assert.deepEqual(be11ApprovedPostPaths, [
    "/recovery/claims",
    "/recovery/reviews",
  ]);

  assert.match(
    route,
    /process\.env\.STORVEX_BE11_RECOVERY_ENABLED !== "true"/
  );

  assert.match(
    route,
    /withLockedReportingAuthorization/
  );

  assert.match(
    route,
    /storvex_be11_recovery_login/
  );

  assert.match(
    route,
    /financialExecutionAuthorized: false/
  );
  assert.doesNotMatch(route, /marketplaceBE11ClaimReview/);
  assert.doesNotMatch(route, /\$executeRaw/);
});

test("report role cannot authenticate or establish tenant identity", () => {
  assert.match(sql, /NOLOGIN/);
  assert.match(sql, /NOINHERIT/);

  // A reporting role is not sufficient to verify an HTTP tenant.
  // The restricted runtime adapter remains a separate acceptance task.
  assert.doesNotMatch(
    sql,
    /SET\s+(?:LOCAL\s+)?(?:app|request)\.tenant/i
  );
});
