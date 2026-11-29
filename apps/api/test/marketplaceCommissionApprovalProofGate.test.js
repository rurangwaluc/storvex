"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const sql = fs.readFileSync(
  "apps/api/src/modules/marketplace/marketplaceCommissionApprovalProofGateDraft.sql",
  "utf8"
);

test("approval proof gate exists", () => {
  assert.match(
    sql,
    /CREATE FUNCTION\s+public\."marketplaceApproveCommissionPolicyWithProof"/
  );
});

test("proof gate executes under protected owner", () => {
  assert.match(sql, /SECURITY DEFINER/);
  assert.match(
    sql,
    /OWNER TO storvex_marketplace_policy_owner/
  );
});

test("canonical payload uses the approved format", () => {
  assert.match(sql, /'STORVEX_APPROVAL_V1'/);
  assert.match(sql, /p_platform_user_id/);
  assert.match(sql, /p_policy_id/);
  assert.match(sql, /p_nonce/);
  assert.match(sql, /p_expires_at::text/);
  assert.match(sql, /chr\(10\)/);
});

test("database performs HMAC verification", () => {
  assert.match(sql, /public\.hmac\(/);
  assert.match(
    sql,
    /v_expected IS DISTINCT FROM p_signature/
  );
});

test("proof expiration is enforced", () => {
  assert.match(sql, /p_expires_at <= v_now/);
  assert.match(
    sql,
    /p_expires_at > v_now \+ 120/
  );
});

test("signing key is in protected database table", () => {
  assert.match(
    sql,
    /CREATE TABLE public\."MarketplaceCommissionApprovalProofKey"/
  );
  assert.match(
    sql,
    /REVOKE ALL\s+ON public\."MarketplaceCommissionApprovalProofKey"\s+FROM PUBLIC/
  );
  assert.match(
    sql,
    /"MarketplaceCommissionApprovalProofKey"\s+FORCE ROW LEVEL SECURITY/
  );
});

test("no signing key is embedded in source", () => {
  assert.doesNotMatch(
    sql,
    /INSERT INTO public\."MarketplaceCommissionApprovalProofKey"/
  );
});

test("nonce uniqueness prevents replay", () => {
  assert.match(
    sql,
    /"nonce" text PRIMARY KEY/
  );
  assert.match(
    sql,
    /INSERT INTO public\."MarketplaceCommissionApprovalProofNonce"/
  );
});

test("nonce history cannot be changed or deleted", () => {
  assert.match(
    sql,
    /BEFORE UPDATE OR DELETE\s+ON public\."MarketplaceCommissionApprovalProofNonce"/
  );
});

test("proof verification precedes nonce consumption", () => {
  const verify = sql.indexOf(
    "v_expected IS DISTINCT FROM p_signature"
  );

  const consume = sql.indexOf(
    'INSERT INTO public."MarketplaceCommissionApprovalProofNonce"'
  );

  assert.ok(verify >= 0);
  assert.ok(consume > verify);
});

test("original protected approval follows nonce insertion", () => {
  const consume = sql.indexOf(
    'INSERT INTO public."MarketplaceCommissionApprovalProofNonce"'
  );

  const approve = sql.indexOf(
    'v_result :=\n    public."marketplaceApproveCommissionPolicy"'
  );

  assert.ok(approve > consume);
});

test("new proof function is not publicly executable", () => {
  assert.match(
    sql,
    /REVOKE ALL ON FUNCTION\s+public\."marketplaceApproveCommissionPolicyWithProof"/
  );
  assert.doesNotMatch(
    sql,
    /^\s*GRANT\s+EXECUTE\b/gim
  );
});

test("mounted route does not invoke the retired V1 proof function", () => {
  const app = fs.readFileSync(
    "apps/api/src/app.js",
    "utf8"
  );

  const route = fs.readFileSync(
    "apps/api/src/modules/marketplace/marketplaceCommissionApproval.routes.js",
    "utf8"
  );

  assert.match(
    app,
    /marketplaceCommissionApproval\.routes/
  );

  assert.doesNotMatch(
    route,
    /marketplaceApproveCommissionPolicyWithProof/
  );
});
