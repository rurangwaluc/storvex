"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");

const {
  createApprovalProofV2,
} = require(
  "../src/modules/marketplace/marketplaceCommissionApprovalProofV2"
);

const DB = "storvex_marketplace_v2_proof_test";
const KEY = Buffer.alloc(32, 0x74);

const BASE = "apps/api/src/modules/marketplace/";

const read = path => fs.readFileSync(path, "utf8");

const migration = read(
  "apps/api/prisma/migrations/20261029143000_marketplace_commission_policy/migration.sql"
);
const protectedSql = read(
  BASE + "marketplaceCommissionProtectedApprovalDraft.sql"
);
const v1Gate = read(
  BASE + "marketplaceCommissionApprovalProofGateDraft.sql"
);
const v2Gate = read(
  BASE + "marketplaceCommissionApprovalProofGateV2Draft.sql"
);

function run(sql) {
  if (
    !process.env.STORVEX_BE02_TEST_SOCKET ||
    !process.env.STORVEX_BE02_TEST_PORT ||
    !process.env.STORVEX_BE02_TEST_USER
  ) {
    throw new Error("BE02_ISOLATED_POSTGRES_REQUIRED");
  }

  const result = spawnSync(
    "psql",
    [
      "-X", "-w",
      "-h", process.env.STORVEX_BE02_TEST_SOCKET,
      "-p", process.env.STORVEX_BE02_TEST_PORT,
      "-U", process.env.STORVEX_BE02_TEST_USER,
      "-d", DB,
      "-v", "ON_ERROR_STOP=1",
      "-At", "-P", "pager=off",
    ],
    {
      input: sql,
      encoding: "utf8",
      timeout: 30000,
      maxBuffer: 2 * 1024 * 1024,
    }
  );

  if (result.error) throw result.error;

  assert.equal(
    result.status,
    0,
    `PostgreSQL test failed: ${result.stderr}`
  );

  return result.stdout;
}

function transaction(tenantId, shouldApprove, replayProbe = false) {
  assert.match(tenantId, /^[a-z-]+$/);

  const policyId = "policy-hj";
  const actorId = "owner-hj";
  const effectiveFrom =
    new Date(Date.now() + 86400000).toISOString();

  const proof = createApprovalProofV2({
    actorId,
    tenantId,
    policyId,
    effectiveFrom,
    signingKey: KEY,
  });

  const call = `
public."marketplaceApproveCommissionPolicyWithProofV2"(
  '${policyId}'::text,
  '${tenantId}'::text,
  '${actorId}'::text,
  '${effectiveFrom}'::timestamp(3),
  '${proof.nonce}'::text,
  ${proof.expiresAt}::bigint,
  '${proof.signature}'::text
)`;

  const approvalSql = replayProbe
    ? `
DO $replay$
BEGIN
  BEGIN
    PERFORM ${call};
    RAISE EXCEPTION 'REPLAY_UNEXPECTEDLY_ACCEPTED'
      USING ERRCODE = 'P0001';
  EXCEPTION
    WHEN unique_violation THEN
      RAISE NOTICE 'PASS: Reused nonce rejected';
  END;
END;
$replay$;
`
    : shouldApprove
    ? `SELECT ${call} AS "policyId";`
    : `
DO $expected_failure$
BEGIN
  BEGIN
    PERFORM ${call};

    RAISE EXCEPTION 'CROSS_TENANT_APPROVAL_ACCEPTED';
  EXCEPTION
    WHEN SQLSTATE '42501' THEN
      IF SQLERRM <> 'Tenant policy draft unavailable'
      THEN
        RAISE;
      END IF;
  END;
END;
$expected_failure$;
`;

  const verificationSql = replayProbe
    ? `
DO $verify_replay$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public."MarketplaceCommissionPolicy"
    WHERE "id" = 'policy-hj'
      AND "tenantId" = 'tenant-hj'
      AND "status" = 'DRAFT'
  )
  OR EXISTS (
    SELECT 1
    FROM public."MarketplaceCommissionApprovalAudit"
    WHERE "policyId" = 'policy-hj'
  )
  OR (
    SELECT count(*)
    FROM public."MarketplaceCommissionApprovalProofNonce"
    WHERE "nonce" = '${proof.nonce}'
  ) <> 1
  THEN
    RAISE EXCEPTION 'REPLAY_ATOMICITY_FAILED';
  END IF;
END;
$verify_replay$;
`
    : shouldApprove
    ? `
DO $verify$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public."MarketplaceCommissionPolicy" p
    JOIN public."MarketplaceCommissionApprovalAudit" a
      ON a."policyId" = p."id"
    JOIN public."MarketplaceCommissionApprovalProofNonce" n
      ON n."policyId" = p."id"
    WHERE p."id" = 'policy-hj'
      AND p."tenantId" = 'tenant-hj'
      AND p."status" = 'APPROVED'
      AND p."approvedByPlatformUserId" = 'owner-hj'
      AND a."tenantId" = p."tenantId"
      AND a."approvedAt" = p."approvedAt"
      AND a."effectiveFrom" = p."effectiveFrom"
      AND n."nonce" = '${proof.nonce}'
      AND n."actorId" = 'owner-hj'
  ) THEN
    RAISE EXCEPTION 'V2_APPROVAL_AUDIT_NONCE_INVALID';
  END IF;
END;
$verify$;
`
    : `
DO $verify$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public."MarketplaceCommissionPolicy"
    WHERE "id" = 'policy-hj'
      AND "tenantId" = 'tenant-hj'
      AND "status" = 'DRAFT'
  )
  OR EXISTS (
    SELECT 1 FROM public."MarketplaceCommissionApprovalAudit"
    WHERE "policyId" = 'policy-hj'
  )
  OR EXISTS (
    SELECT 1 FROM public."MarketplaceCommissionApprovalProofNonce"
    WHERE "nonce" = '${proof.nonce}'
  )
  THEN
    RAISE EXCEPTION 'CROSS_TENANT_REJECTION_NOT_ATOMIC';
  END IF;
END;
$verify$;
`;

  return `
BEGIN;
SET LOCAL statement_timeout = '25s';
SET LOCAL lock_timeout = '3s';

CREATE EXTENSION IF NOT EXISTS pgcrypto
WITH SCHEMA public;

DO $be04_role$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'storvex_marketplace_policy_owner'
  ) THEN
    CREATE ROLE storvex_marketplace_policy_owner
  NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS
  NOCREATEDB NOCREATEROLE;
  END IF;
END;
$be04_role$;

DO $be04_role$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'storvex_marketplace_approval_executor'
  ) THEN
    CREATE ROLE storvex_marketplace_approval_executor
  NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS
  NOCREATEDB NOCREATEROLE;
  END IF;
END;
$be04_role$;

CREATE TABLE public."Tenant" (
  id text PRIMARY KEY
);

CREATE TABLE public.platform_users (
  id text PRIMARY KEY,
  role text NOT NULL,
  "isActive" boolean NOT NULL
);

INSERT INTO public."Tenant"
VALUES ('tenant-hj'), ('other-tenant-hj');

INSERT INTO public.platform_users
VALUES ('owner-hj', 'PLATFORM_OWNER', true);

${migration}

${protectedSql}

${v1Gate}

${v2Gate}

INSERT INTO public."MarketplaceCommissionPolicy" (
  "id", "tenantId", "version", "rateBps"
)
VALUES (
  'policy-hj', 'tenant-hj', 1, 250
);

INSERT INTO public."MarketplaceCommissionApprovalProofKey" (
  "id", "keyBytes"
)
VALUES (
  1, decode('${KEY.toString("hex")}', 'hex')
);

GRANT EXECUTE ON FUNCTION
  public."marketplaceApproveCommissionPolicyWithProofV2"(
    text, text, text, timestamp(3), text, bigint, text
  )
TO storvex_marketplace_approval_executor;

DO $permissions$
BEGIN
  IF has_function_privilege(
    'storvex_marketplace_approval_executor',
    'public."marketplaceApproveCommissionPolicy"(text,text,timestamp without time zone)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'UNPROTECTED_APPROVAL_EXPOSED';
  END IF;
END;
$permissions$;

${replayProbe ? `
-- Test-only simulated previous nonce consumption.
-- The policy is deliberately kept in DRAFT status.
INSERT INTO public."MarketplaceCommissionApprovalProofNonce" (
  "nonce", "policyId", "actorId", "expiresAt"
)
VALUES (
  '${proof.nonce}',
  '${policyId}',
  '${actorId}',
  ${proof.expiresAt}
);
` : ""}

SET LOCAL ROLE storvex_marketplace_approval_executor;

${approvalSql}

RESET ROLE;

${verificationSql}

ROLLBACK;
`;
}

test(
  "V2 signed proof approves only its matching PostgreSQL tenant",
  () => {
    const output = run(transaction("tenant-hj", true));

    assert.ok(
      output.split("\n").map(x => x.trim())
        .includes("policy-hj")
    );
  }
);

test(
  "V2 signed proof for another tenant fails atomically",
  () => {
    run(transaction("other-tenant-hj", false));
  }
);

test("V2 test database has no retained approval objects", () => {
  const output = run(`
SELECT
  to_regclass('public."MarketplaceCommissionPolicy"') IS NULL
  AND to_regclass('public."MarketplaceCommissionApprovalProofNonce"') IS NULL
  AND to_regclass('public."MarketplaceCommissionApprovalAudit"') IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname IN (
      'storvex_marketplace_policy_owner',
      'storvex_marketplace_approval_executor'
    )
    AND (
      rolcanlogin OR rolsuper OR rolbypassrls
      OR rolcreatedb OR rolcreaterole
    )
  );
`);

  assert.equal(output.trim(), "t");
});

test(
  "V2 PostgreSQL rejects consumed nonce on a fresh draft",
  () => {
    run(transaction("tenant-hj", false, true));
  }
);
