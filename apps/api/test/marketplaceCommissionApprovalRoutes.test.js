"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const routePath = path.join(
  __dirname,
  "../src/modules/marketplace/marketplaceCommissionApproval.routes.js"
);

const source = fs.readFileSync(routePath, "utf8");

test("route uses POST for policy approval", () => {
  assert.match(
    source,
    /router\.post\(\s*"\/:policyId\/approve"/
  );
});

test("requires existing platform authentication", () => {
  assert.match(
    source,
    /requirePlatformAuth,\s*requirePlatformRole/
  );
});

test("requires platform owner role", () => {
  assert.match(
    source,
    /requirePlatformRole\("PLATFORM_OWNER"\)/
  );
});

test("uses commission approval access guard", () => {
  assert.match(
    source,
    /requireMarketplaceCommissionApprovalOwner,\s*createWeb05ApprovalHandler/
  );
});

test("does not authorize database execution", () => {
  assert.doesNotMatch(
    source,
    /\$queryRaw|\$executeRaw|\$transaction|\.update\(|\.create\(/
  );
});

test("does not accept client-supplied approver identity", () => {
  assert.doesNotMatch(
    source,
    /req\.body\?\.approvedByPlatformUserId/
  );
});

test("mounted handler owns the disabled-by-default gate", () => {
  assert.match(
    source,
    /createWeb05ApprovalHandler\(\{ makeProvider \}\)/
  );
});

test("responses cannot be cached", () => {
  const handler = fs.readFileSync(path.join(
    __dirname,
    "../src/modules/marketplace/marketplaceCommissionApprovalWeb05Handler.js"
  ), "utf8");
  assert.match(handler, /Cache-Control", "no-store"/);
});

test("route module exports Express router", () => {
  const router = require(routePath);
  assert.equal(typeof router, "function");
});

test("platform approval requires dedicated restricted integration", () => {
  const route = fs.readFileSync(routePath, "utf8");

  assert.match(route, /STORVEX_COMMISSION_APPROVAL_DATABASE_URL/);
  assert.match(route, /storvex_marketplace_approval_http/);

  const app = fs.readFileSync(
    path.join(__dirname, "../src/app.js"),
    "utf8"
  );

  assert.match(
    app,
    /require\(["'].*marketplaceCommissionApproval\.routes/
  );
});

test("approval route is mounted under Platform only", () => {
  const app = fs.readFileSync(
    path.join(__dirname, "../src/app.js"),
    "utf8"
  );

  assert.match(
    app,
    /\/api\/platform\/marketplace\/commission-policies/
  );
});
