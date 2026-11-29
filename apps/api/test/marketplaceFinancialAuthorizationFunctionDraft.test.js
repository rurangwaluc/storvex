"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(
  path.resolve(
    __dirname,
    "../src/modules/marketplace/marketplaceFinancialAuthorizationFunctionDraft.sql"
  ),
  "utf8"
);

test("SQL proposal is expressly review-only and unapplied", () => {
  assert.match(source, /DESIGN PROPOSAL ONLY/);
  assert.match(source, /BEGIN;/);
  assert.match(source, /ROLLBACK;\s*$/);
  assert.match(source, /RETURN 'REVIEW_ONLY'/);
  assert.match(source, /SECURITY DEFINER/);
  assert.match(source, /SET search_path = pg_catalog, pg_temp/);
});

test("function rejects missing or malformed identities", () => {
  for (const name of [
    "p_account_id",
    "p_membership_id",
    "p_tenant_id",
    "p_session_token_hash",
  ]) {
    assert.match(source, new RegExp(`${name} IS NULL`));
  }
  assert.match(source, /FINANCIAL_AUTH_REVIEW_DENIED/);
});

test("four authoritative database records are locked", () => {
  for (const table of [
    "StorvexAccount",
    "StorvexAccountSession",
    "StorvexBusinessMembership",
    "Tenant",
  ]) {
    assert.ok(source.includes(`public."${table}"`));
  }
  assert.match(source, /FOR UPDATE OF a, s, m, t/);
});

test("session and Owner conditions are checked", () => {
  assert.match(source, /s\."tokenId" = p_session_token_hash/);
  assert.match(source, /session_revoked IS DISTINCT FROM false/);
  assert.match(source, /session_expires_at <= clock_timestamp\(\)/);
  assert.match(source, /membership_role IS DISTINCT FROM 'OWNER'/);
  assert.match(source, /membership_status IS DISTINCT FROM 'ACTIVE'/);
  assert.match(source, /tenant_status IS DISTINCT FROM 'ACTIVE'/);
});

test("PUBLIC execution is revoked and no caller granted access", () => {
  assert.match(
    source,
    /REVOKE ALL ON FUNCTION[\s\S]*?FROM PUBLIC;/
  );
  const statements = source
    .split("\n")
    .map(line => line.trim())
    .filter(line => !line.startsWith("--"))
    .join("\n");

  assert.doesNotMatch(statements, /\bGRANT EXECUTE\b/i);
  assert.doesNotMatch(statements, /\bALTER FUNCTION\b/i);
});

test("proposal contains no financial mutations", () => {
  const statements = source
    .split("\n")
    .filter(line => !line.trim().startsWith("--"))
    .join("\n");

  assert.doesNotMatch(
    statements,
    /\b(INSERT INTO|UPDATE public\.|DELETE FROM|CREATE TRIGGER|CREATE TABLE|ALTER TABLE)\b/i
  );
});
