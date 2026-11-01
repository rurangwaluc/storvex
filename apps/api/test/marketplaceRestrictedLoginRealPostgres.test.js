"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { createApprovalProofV2 } = require("../src/modules/marketplace/marketplaceCommissionApprovalProofV2");

const host = process.env.STORVEX_BE02_TEST_HOST;
const port = process.env.STORVEX_BE02_TEST_PORT;
const admin = process.env.STORVEX_BE02_TEST_USER;
const database = process.env.STORVEX_BE02_REAL_DB;
if (!host || !port || !admin || !database || process.env.STORVEX_BE02_DISPOSABLE !== "yes") {
  throw new Error("BE02_DISPOSABLE_POSTGRES_REQUIRED");
}
const role = "storvex_marketplace_approval_executor";
const password = randomBytes(32).toString("hex");
const proofKey = randomBytes(32);
const policyId = "policy-real-login";
const actorId = "owner-real-login";
const tenantId = "tenant-real-login";
const effectiveFrom = new Date(Date.now() + 86400000).toISOString();
const proof = createApprovalProofV2({actorId, tenantId, policyId, effectiveFrom, signingKey: proofKey});
const base = "apps/api/src/modules/marketplace/";
const read = name => fs.readFileSync(name, "utf8");

function psql(sql, restricted = false) {
  const result = spawnSync("psql", ["-X", "-w", "-h", restricted ? host : "/tmp", "-p", port, "-U", restricted ? role : admin,
    "-d", database, "-At", "-v", "ON_ERROR_STOP=1", "-P", "pager=off"], {
    input: sql, encoding: "utf8", timeout: 30000, maxBuffer: 3 * 1024 * 1024,
    env: {...process.env, ...(restricted ? {PGPASSWORD: password} : {})},
  });
  if (result.error) throw result.error;
  return result;
}
function ok(result) {assert.equal(result.status, 0, `PostgreSQL error: ${result.stderr}`); return result.stdout.trim();}
const call = (p = proof, tenant = tenantId) => `SELECT public."marketplaceApproveCommissionPolicyWithProofV2"(
  '${policyId}'::text, '${tenant}'::text, '${actorId}'::text,
  '${effectiveFrom}'::timestamp(3), '${p.nonce}'::text,
  ${p.expiresAt}::bigint, '${p.signature}'::text
);`;

test("real restricted LOGIN from separate PostgreSQL client process enforces V2", () => {
  const setup = `
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;
CREATE ROLE storvex_marketplace_policy_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
CREATE ROLE ${role} LOGIN PASSWORD '${password}' NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
CREATE TABLE public."Tenant" (id text PRIMARY KEY);
CREATE TABLE public.platform_users (id text PRIMARY KEY, role text NOT NULL, "isActive" boolean NOT NULL);
INSERT INTO public."Tenant" VALUES ('${tenantId}'), ('other-real-login');
INSERT INTO public.platform_users VALUES ('${actorId}', 'PLATFORM_OWNER', true);
${read("apps/api/prisma/migrations/20261029143000_marketplace_commission_policy/migration.sql")}
${read(base + "marketplaceCommissionProtectedApprovalDraft.sql")}
${read(base + "marketplaceCommissionApprovalProofGateDraft.sql")}
${read(base + "marketplaceCommissionApprovalProofGateV2Draft.sql")}
INSERT INTO public."MarketplaceCommissionPolicy" ("id","tenantId","version","rateBps") VALUES ('${policyId}','${tenantId}',1,250);
INSERT INTO public."MarketplaceCommissionApprovalProofKey" ("id","keyBytes") VALUES (1, decode('${proofKey.toString("hex")}','hex'));
GRANT EXECUTE ON FUNCTION public."marketplaceApproveCommissionPolicyWithProofV2"(text,text,text,timestamp(3),text,bigint,text) TO ${role};
`;
  ok(psql(setup));

  assert.equal(ok(psql("SELECT current_user, session_user, rolsuper, rolbypassrls FROM pg_roles WHERE rolname=current_user;", true)),
    `${role}|${role}|f|f`);
  const tableRead = psql('SELECT * FROM public."MarketplaceCommissionPolicy";', true);
  assert.notEqual(tableRead.status, 0, "restricted role could SELECT financial table");
  assert.match(tableRead.stderr, /permission denied/i);
  const underlying = psql(`SELECT public."marketplaceApproveCommissionPolicy"('${policyId}', '${actorId}', '${effectiveFrom}'::timestamp(3));`, true);
  assert.notEqual(underlying.status, 0, "restricted role could invoke unprotected approval");
  assert.match(underlying.stderr, /permission denied/i);

  const wrongTenantProof = createApprovalProofV2({actorId, tenantId: "other-real-login", policyId, effectiveFrom, signingKey: proofKey});
  const wrongTenant = psql(call(wrongTenantProof, "other-real-login"), true);
  assert.notEqual(wrongTenant.status, 0, "wrong-tenant proof was accepted");
  assert.match(wrongTenant.stderr, /Tenant policy draft unavailable|permission denied/i);

  assert.equal(ok(psql(call(), true)), policyId);
  const replay = psql(call(), true);
  assert.notEqual(replay.status, 0, "replayed proof was accepted");
  const state = ok(psql(`SELECT p."status", (SELECT count(*) FROM public."MarketplaceCommissionApprovalAudit" a WHERE a."policyId"=p."id") FROM public."MarketplaceCommissionPolicy" p WHERE p."id"='${policyId}';`));
  assert.equal(state, "APPROVED|1");
});
