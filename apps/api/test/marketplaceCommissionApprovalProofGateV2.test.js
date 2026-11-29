"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const sql = fs.readFileSync(
  "apps/api/src/modules/marketplace/marketplaceCommissionApprovalProofGateV2Draft.sql",
  "utf8"
);

test("V2 gate has seven signed parameters", () => {
  assert.match(
    sql,
    /marketplaceApproveCommissionPolicyWithProofV2"\([\s\S]*?p_policy_id text,[\s\S]*?p_tenant_id text,[\s\S]*?p_platform_user_id text,[\s\S]*?p_effective_from timestamp\(3\),[\s\S]*?p_nonce text,[\s\S]*?p_expires_at bigint,[\s\S]*?p_signature text/
  );
});

test("gate runs with protected owner privileges", () => {
  assert.match(sql, /SECURITY DEFINER/);
  assert.match(sql, /SET search_path = pg_catalog, pg_temp/);
  assert.match(
    sql,
    /OWNER TO storvex_marketplace_policy_owner/
  );
});

test("V2 tenant is in canonical signed bytes", () => {
  assert.match(
    sql,
    /'STORVEX_APPROVAL_V2',\s*p_platform_user_id,\s*p_tenant_id,\s*p_policy_id/
  );
  assert.match(sql, /chr\(10\)/);
});

test("database independently verifies HMAC", () => {
  assert.match(sql, /public\.hmac\(/);
  assert.match(sql, /convert_to\(v_payload, 'UTF8'\)/);
  assert.match(sql, /v_expected IS DISTINCT FROM p_signature/);
});

test("expiration is checked in PostgreSQL", () => {
  assert.match(sql, /p_expires_at <= v_now/);
  assert.match(sql, /p_expires_at > v_now \+ 120/);
});

test("exact tenant draft is locked", () => {
  assert.match(
    sql,
    /WHERE p\."id" = p_policy_id\s*AND p\."tenantId" = p_tenant_id\s*AND p\."status" = 'DRAFT'\s*FOR UPDATE OF p/
  );
});

test("nonce is consumed before approval", () => {
  const nonce = sql.indexOf(
    'INSERT INTO public."MarketplaceCommissionApprovalProofNonce"'
  );
  const approval = sql.indexOf(
    'v_result := public."marketplaceApproveCommissionPolicy"'
  );

  assert.ok(nonce >= 0);
  assert.ok(approval > nonce);
});

test("protected approval and audit logic reused", () => {
  assert.match(
    sql,
    /public\."marketplaceApproveCommissionPolicy"\(\s*p_policy_id,\s*p_platform_user_id,\s*p_effective_from/
  );
  assert.match(sql, /v_result IS DISTINCT FROM v_policy_id/);
});

test("public function execution is revoked", () => {
  assert.match(sql, /REVOKE ALL ON FUNCTION/);
  assert.match(sql, /FROM PUBLIC/);
  assert.doesNotMatch(sql, /^\s*GRANT EXECUTE\b/m);
});

test("V2 proof seed is not embedded in migrations or application code", () => {
  assert.doesNotMatch(
    sql,
    /^\s*INSERT INTO public\."MarketplaceCommissionApprovalProofKey"/m
  );

  const app = fs.readFileSync(
    "apps/api/src/app.js", "utf8"
  );

  assert.match(
    app,
    /marketplaceCommissionApproval\.routes/
  );
});
