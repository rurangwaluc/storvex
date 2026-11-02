"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const sql = fs.readFileSync(
  path.join(
    __dirname,
    "../src/modules/marketplace",
    "marketplaceCommissionProtectedApprovalDraft.sql"
  ),
  "utf8"
);

test("dedicated approval audit table exists", () => {
  assert.match(
    sql,
    /CREATE TABLE public\."MarketplaceCommissionApprovalAudit"/
  );
});

test("each policy can have only one approval audit", () => {
  assert.match(
    sql,
    /"policyId" TEXT PRIMARY KEY/
  );
});

test("audit records the actual approved rate and version", () => {
  assert.match(
    sql,
    /INSERT INTO public\."MarketplaceCommissionApprovalAudit"/
  );

  assert.match(
    sql,
    /c\."version",\s+c\."rateBps"/
  );
});

test("audit uses the actual approved platform identity", () => {
  assert.match(
    sql,
    /c\."approvedByPlatformUserId"/
  );
});

test("audit insertion follows the policy update", () => {
  const update = sql.indexOf(
    'UPDATE public."MarketplaceCommissionPolicy" c'
  );

  const insert = sql.lastIndexOf(
    'INSERT INTO public."MarketplaceCommissionApprovalAudit"'
  );

  const result = sql.lastIndexOf("RETURN v_policy_id;");

  assert.ok(update >= 0);
  assert.ok(insert > update);
  assert.ok(result > insert);
});

test("audit cannot be updated or deleted", () => {
  assert.match(
    sql,
    /BEFORE UPDATE OR DELETE\s+ON public\."MarketplaceCommissionApprovalAudit"/
  );

  assert.match(
    sql,
    /Commission approval audit is immutable/
  );
});

test("audit table has dedicated protected ownership", () => {
  assert.match(
    sql,
    /ALTER TABLE public\."MarketplaceCommissionApprovalAudit"\s+OWNER TO storvex_marketplace_policy_owner/
  );
});

test("audit table uses forced row-level security", () => {
  assert.match(
    sql,
    /ALTER TABLE public\."MarketplaceCommissionApprovalAudit"\s+FORCE ROW LEVEL SECURITY/
  );
});

test("public audit access is revoked", () => {
  assert.match(
    sql,
    /REVOKE ALL ON public\."MarketplaceCommissionApprovalAudit"\s+FROM PUBLIC/
  );
});

test("ordinary application receives no audit privileges", () => {
  assert.doesNotMatch(
    sql,
    /GRANT (?:SELECT|INSERT|UPDATE|DELETE|ALL) ON public\."MarketplaceCommissionApprovalAudit"/
  );
});
