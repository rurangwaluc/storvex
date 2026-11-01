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
    /requireMarketplaceCommissionApprovalOwner,\s*unavailable/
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

test("returns unavailable while approval is disabled", () => {
  assert.match(
    source,
    /status\(503\)\.json/
  );
  assert.match(
    source,
    /MARKETPLACE_COMMISSION_APPROVAL_NOT_ENABLED/
  );
});

test("responses cannot be cached", () => {
  assert.match(
    source,
    /Cache-Control", "no-store"/
  );
});

test("route module exports Express router", () => {
  const router = require(routePath);
  assert.equal(typeof router, "function");
});

test("platform approval stays unavailable until authorized integration", () => {
  const route = fs.readFileSync(routePath, "utf8");

  assert.match(
    route,
    /MARKETPLACE_COMMISSION_APPROVAL_NOT_ENABLED/
  );

  assert.match(
    route,
    /return res\.status\(503\)\.json/
  );

  const app = fs.readFileSync(
    path.join(__dirname, "../src/app.js"),
    "utf8"
  );

  assert.doesNotMatch(
    app,
    /require\(["'].*marketplaceCommissionApproval\.routes/
  );
});

test("approval route remains unmounted", () => {
  const app = fs.readFileSync(
    path.join(__dirname, "../src/app.js"),
    "utf8"
  );

  assert.doesNotMatch(
    app,
    /marketplaceCommissionApproval\.routes/
  );
});
