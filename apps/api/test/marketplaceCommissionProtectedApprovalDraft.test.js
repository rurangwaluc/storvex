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

test("policy table transfers to protected owner", () => {
  assert.match(
    sql,
    /ALTER TABLE public\."MarketplaceCommissionPolicy"\s+OWNER TO storvex_marketplace_policy_owner/
  );
});

test("policy is protected by forced RLS", () => {
  assert.match(sql, /FORCE ROW LEVEL SECURITY/);
  assert.match(
    sql,
    /FOR ALL TO storvex_marketplace_policy_owner/
  );
});

test("only draft to approved transition is permitted", () => {
  assert.match(sql, /OLD\."status" <> 'DRAFT'/);
  assert.match(sql, /NEW\."status" <> 'APPROVED'/);
  assert.match(sql, /Commission policy mutation forbidden/);
});

test("approved rates and scope cannot be changed", () => {
  for (const field of [
    "tenantId", "version", "countryCode",
    "currency", "commissionBase", "rateBps",
  ]) {
    assert.ok(sql.includes(
      `NEW."${field}" IS DISTINCT FROM OLD."${field}"`
    ));
  }
});

test("approver must be active platform owner", () => {
  assert.match(sql, /FROM public\.platform_users p/);
  assert.match(sql, /p\.role::text = 'PLATFORM_OWNER'/);
  assert.match(sql, /p\."isActive" IS TRUE/);
  assert.match(sql, /FOR UPDATE OF p/);
});

test("policy approval locks the existing draft", () => {
  assert.match(sql, /FOR UPDATE OF c/);
  assert.match(sql, /c\."status" = 'DRAFT'/);
});

test("approval function uses dedicated protected owner", () => {
  assert.match(sql, /SECURITY DEFINER/);
  assert.match(
    sql,
    /OWNER TO storvex_marketplace_policy_owner/
  );
  assert.match(
    sql,
    /SET search_path = pg_catalog, pg_temp/
  );
});

test("staff lock requires restricted column privileges", () => {
  assert.match(
    sql,
    /GRANT SELECT ON public\.platform_users\s+TO storvex_marketplace_policy_owner/
  );
  assert.match(
    sql,
    /GRANT UPDATE \(id\) ON public\.platform_users\s+TO storvex_marketplace_policy_owner/
  );
  assert.match(
    sql,
    /marketplacePreventPolicyOwnerStaffMutationTrigger/
  );
  assert.match(sql, /FOR UPDATE OF p/);
});

test("no application execution privilege is granted", () => {
  assert.doesNotMatch(
    sql,
    /^\s*GRANT\s+EXECUTE\b/gim
  );
  assert.match(
    sql,
    /FROM PUBLIC/
  );
});

test("existing policies cannot be deleted", () => {
  assert.match(
    sql,
    /Commission policy deletion forbidden/
  );
});

test("no payment or ledger posting occurs", () => {
  assert.doesNotMatch(
    sql,
    /\bINSERT INTO\s+public\."MarketplaceLedger/i
  );
  assert.doesNotMatch(
    sql,
    /\bUPDATE\s+public\."MarketplaceLedger/i
  );
});
