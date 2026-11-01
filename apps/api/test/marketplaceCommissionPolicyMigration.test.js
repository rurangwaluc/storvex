"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const sql = fs.readFileSync(
  path.join(
    __dirname,
    "../prisma/migrations",
    "20261029143000_marketplace_commission_policy",
    "migration.sql"
  ),
  "utf8"
);

test("policy has tenant-scoped versions", () => {
  assert.match(sql, /CREATE TABLE public\."MarketplaceCommissionPolicy"/);
  assert.match(sql, /"tenantId" TEXT NOT NULL/);
  assert.match(sql, /"version" INTEGER NOT NULL/);
  assert.match(sql, /MarketplaceCommissionPolicy_tenantId_version_key/);
});

test("commission rates are bounded", () => {
  assert.match(sql, /"rateBps" BETWEEN 0 AND 10000/);
});

test("market and commission base are restricted", () => {
  assert.match(sql, /"countryCode" = 'RW' AND "currency" = 'RWF'/);
  assert.match(sql, /"commissionBase" = 'ITEM_SUBTOTAL'/);
});

test("approval requires linked account and timestamps", () => {
  assert.match(sql, /MarketplaceCommissionPolicy_approval_check/);
  assert.match(sql, /"approvedByPlatformUserId" IS NOT NULL/);
  assert.match(sql, /"effectiveFrom" >= "approvedAt"/);
});

test("approver references platform staff, not business accounts", () => {
  assert.match(
    sql,
    /REFERENCES public\."platform_users"\("id"\)/
  );
  assert.match(sql, /"approvedByPlatformUserId"/);
  assert.doesNotMatch(
    sql,
    /REFERENCES public\."StorvexAccount"/
  );
});

test("approval remains disabled", () => {
  assert.match(sql, /NEW\."status" <> 'DRAFT'/);
  assert.match(sql, /Commission policy approval is disabled/);
});

test("existing policy mutation is prohibited", () => {
  assert.match(sql, /IF TG_OP = 'DELETE' THEN/);
  assert.match(sql, /IF TG_OP = 'UPDATE' THEN/);
  assert.match(sql, /OLD\."status" <> 'DRAFT'/);
  assert.match(sql, /NEW\."status" <> 'CANCELLED'/);
  assert.match(sql, /NEW\."cancelledAt" IS NULL/);
  assert.match(sql, /current_user <> 'storvex_marketplace_policy_owner'/);
  assert.match(sql, /NEW\."rateBps" IS DISTINCT FROM OLD\."rateBps"/);
  assert.match(sql, /NEW\."tenantId" IS DISTINCT FROM OLD\."tenantId"/);
  assert.match(sql, /IF NEW\."status" <> 'DRAFT' THEN/);
  assert.match(sql, /BEFORE INSERT OR UPDATE OR DELETE/);
});

test("policy requires RLS and denies public access", () => {
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /FORCE ROW LEVEL SECURITY/);
  assert.match(sql, /REVOKE ALL ON public\."MarketplaceCommissionPolicy"/);
  assert.doesNotMatch(sql, /^\s*CREATE POLICY\b/gim);
});

test("migration grants no financial privileges", () => {
  assert.doesNotMatch(
    sql,
    /^\s*GRANT\s+(?:ALL|SELECT|INSERT|UPDATE|DELETE)\b/gim
  );
});
