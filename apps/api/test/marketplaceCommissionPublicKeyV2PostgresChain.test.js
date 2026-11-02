"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const jwt = require("jsonwebtoken");
const { generateKeyPairSync } = require("node:crypto");

const {
  createMarketplacePlatformPublicJwtVerifierDraft,
} = require("../src/modules/marketplace/marketplacePlatformPublicJwtVerifierDraft");


const {
  createMarketplaceCommissionPublicKeyProofAuthorityV2Draft,
} = require("../src/modules/marketplace/marketplaceCommissionPublicKeyProofAuthorityV2Draft");

const {
  createMarketplaceCommissionProofApprovalHandlerV2,
} = require("../src/modules/marketplace/marketplaceCommissionProofApprovalHandlerV2");

const {
  executeMarketplaceCommissionProofApprovalV2,
} = require("../src/modules/marketplace/marketplaceCommissionApprovalProofExecutorV2");

const DB = "storvex_marketplace_security_test";
const { publicKey, privateKey } =
  generateKeyPairSync("rsa", { modulusLength: 2048 });

const publicPem = publicKey.export({
  type: "spki",
  format: "pem",
});
const KEY = Buffer.alloc(32, 0x7b);

const read = name => fs.readFileSync(name, "utf8");
const BASE = "apps/api/src/modules/marketplace/";

const migration = read(
  "apps/api/prisma/migrations/20261029143000_marketplace_commission_policy/migration.sql"
);
const protectedSql = read(
  BASE + "marketplaceCommissionProtectedApprovalDraft.sql"
);
const v1Sql = read(
  BASE + "marketplaceCommissionApprovalProofGateDraft.sql"
);
const v2Sql = read(
  BASE + "marketplaceCommissionApprovalProofGateV2Draft.sql"
);

function psql(sql) {
  const result = spawnSync("sudo", [
    "-n", "-u", "postgres",
    "psql", "-X", "-w",
    "-d", DB,
    "-v", "ON_ERROR_STOP=1",
    "-At", "-P", "pager=off",
  ], {
    input: sql,
    encoding: "utf8",
    timeout: 30000,
    maxBuffer: 2 * 1024 * 1024,
  });

  if (result.error) throw result.error;
  return result;
}

function databaseApproval({
  policyId,
  tenantId,
  actorId,
  date,
  nonce,
  expiresAt,
  signature,
  actualTenant,
  databaseRole,
  databaseActive,
}) {
  assert.ok([
    "PLATFORM_OWNER",
    "PLATFORM_ADMIN",
  ].includes(databaseRole));
  assert.equal(typeof databaseActive, "boolean");

  for (const id of [policyId, tenantId, actorId, actualTenant]) {
    assert.match(id, /^[A-Za-z0-9_-]{1,128}$/);
  }
  assert.match(nonce, /^[0-9a-f-]{36}$/);
  assert.match(signature, /^[0-9a-f]{64}$/);
  assert.ok(Number.isSafeInteger(expiresAt));
  assert.ok(date instanceof Date);

  const effectiveIso = date.toISOString();

  const sql = `
BEGIN;
SET LOCAL statement_timeout = '25s';
SET LOCAL lock_timeout = '3s';

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;

DO $roles$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'storvex_marketplace_policy_owner'
  ) THEN
    CREATE ROLE storvex_marketplace_policy_owner
      NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS
      NOCREATEDB NOCREATEROLE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'storvex_marketplace_approval_executor'
  ) THEN
    CREATE ROLE storvex_marketplace_approval_executor
      NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS
      NOCREATEDB NOCREATEROLE;
  END IF;
END;
$roles$;

CREATE TABLE public."Tenant" (
  id text PRIMARY KEY
);

CREATE TABLE public.platform_users (
  id text PRIMARY KEY,
  role text NOT NULL,
  "isActive" boolean NOT NULL
);

INSERT INTO public."Tenant"
VALUES ('tenant-hm'), ('tenant-other-hm');

INSERT INTO public.platform_users
VALUES (
  'owner-hm',
  '${databaseRole}',
  ${databaseActive ? "true" : "false"}
);

${migration}

${protectedSql}

${v1Sql}

${v2Sql}

INSERT INTO public."MarketplaceCommissionPolicy" (
  "id", "tenantId", "version", "rateBps"
)
VALUES (
  'policy-hm', '${actualTenant}', 1, 250
);

INSERT INTO public."MarketplaceCommissionApprovalProofKey" (
  "id", "keyBytes"
)
VALUES (1, decode('${KEY.toString("hex")}', 'hex'));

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

SET LOCAL ROLE storvex_marketplace_approval_executor;

SELECT public."marketplaceApproveCommissionPolicyWithProofV2"(
  '${policyId}'::text,
  '${tenantId}'::text,
  '${actorId}'::text,
  '${effectiveIso}'::timestamp(3),
  '${nonce}'::text,
  ${expiresAt}::bigint,
  '${signature}'::text
) AS "policyId";

RESET ROLE;

DO $verify$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public."MarketplaceCommissionPolicy" p
    JOIN public."MarketplaceCommissionApprovalAudit" a
      ON a."policyId" = p."id"
    JOIN public."MarketplaceCommissionApprovalProofNonce" n
      ON n."policyId" = p."id"
    WHERE p."id" = 'policy-hm'
      AND p."tenantId" = 'tenant-hm'
      AND p."status" = 'APPROVED'
      AND p."approvedByPlatformUserId" = 'owner-hm'
      AND a."tenantId" = p."tenantId"
      AND a."approvedAt" = p."approvedAt"
      AND n."nonce" = '${nonce}'
  ) THEN
    RAISE EXCEPTION 'APPROVAL_AUDIT_NONCE_INTEGRITY_FAILED';
  END IF;
END;
$verify$;

ROLLBACK;
`;

  const result = psql(sql);

  if (result.status !== 0) {
    throw new Error("PROTECTED_POSTGRES_V2_REJECTED");
  }

  if (
    !result.stdout.split("\n")
      .map(line => line.trim())
      .includes(policyId)
  ) {
    throw new Error("PROTECTED_POSTGRES_RESULT_INVALID");
  }

  return [{ policyId }];
}

function fixture({
  requestedTenant = "tenant-hm",
  authorityTenant = "tenant-hm",
  databaseTenant = "tenant-hm",
  databaseRole = "PLATFORM_OWNER",
  databaseActive = true,
  tokenMode = "RS256",
} = {}) {
  const counts = { queries: 0 };
  const effectiveFrom =
    new Date(Date.now() + 86400000).toISOString();

  const tokenVerifier =
    createMarketplacePlatformPublicJwtVerifierDraft({
      publicKey: publicPem,
    });

  const authority =
    createMarketplaceCommissionPublicKeyProofAuthorityV2Draft({
      tokenVerifier,
      proofSigningKey: KEY,
      reader: {
        platformUser: {
          async findUnique() {
            return {
              id: "owner-hm",
              role: "PLATFORM_OWNER",
              isActive: true,
            };
          },
        },
        marketplaceCommissionPolicy: {
          async findUnique() {
            return {
              id: "policy-hm",
              tenantId: authorityTenant,
              status: "DRAFT",
            };
          },
        },
      },
    });

  const transactionProvider = {
    async $transaction(callback) {
      return callback({
        async $queryRaw(strings, ...args) {
          counts.queries++;

          assert.match(
            strings.join("?"),
            /marketplaceApproveCommissionPolicyWithProofV2/
          );
          assert.equal(args.length, 7);

          return databaseApproval({
            policyId: args[0],
            tenantId: args[1],
            actorId: args[2],
            date: new Date(args[3]),
            nonce: args[4],
            expiresAt: Number(args[5]),
            signature: args[6],
            actualTenant: databaseTenant,
            databaseRole,
            databaseActive,
          });
        },
      });
    },
  };

  const handler =
    createMarketplaceCommissionProofApprovalHandlerV2({
      proofAuthority: authority,
      transactionProvider,
      execute: executeMarketplaceCommissionProofApprovalV2,
    });

  const token = jwt.sign({
    sub: "owner-hm",
    userId: "owner-hm",
    scope: "PLATFORM",
    tokenType: "PLATFORM_ACCESS",
  }, tokenMode === "HS256"
    ? "test-symmetric-secret-not-for-approval".repeat(2)
    : privateKey, {
    algorithm: tokenMode,
    expiresIn: "5m",
  });

  async function invoke() {
    const req = {
      headers: { authorization: `Bearer ${token}` },
      params: {
        tenantId: requestedTenant,
        policyId: "policy-hm",
      },
      body: { effectiveFrom },
      platformUser: {
        id: "owner-hm",
        role: "PLATFORM_OWNER",
        isActive: true,
      },
      marketplaceCommissionApprovalActor: {
        platformUserId: "owner-hm",
        role: "PLATFORM_OWNER",
        transactionRevalidationRequired: true,
        approvalAuthorized: false,
      },
    };

    const res = {
      statusCode: 200,
      body: null,
      set() { return this; },
      status(value) {
        this.statusCode = value;
        return this;
      },
      json(value) {
        this.body = value;
        return this;
      },
    };

    await handler(req, res);
    return res;
  }

  return { invoke, counts };
}

test("complete V2 chain approves through real PostgreSQL", async () => {
  const f = fixture();
  const result = await f.invoke();

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.status, "APPROVED");
  assert.equal(result.body.tenantId, "tenant-hm");
  assert.equal(f.counts.queries, 1);
});

test("wrong requested tenant stops before SQL", async () => {
  const f = fixture({
    requestedTenant: "tenant-other-hm",
  });

  const result = await f.invoke();

  assert.equal(result.statusCode, 503);
  assert.equal(f.counts.queries, 0);
});

test("real PostgreSQL rejects tenant mismatch after issuance", async () => {
  const f = fixture({
    databaseTenant: "tenant-other-hm",
  });

  const result = await f.invoke();

  assert.equal(result.statusCode, 503);
  assert.notEqual(result.body?.status, "APPROVED");
  assert.equal(f.counts.queries, 1);
});

test("PostgreSQL leaves no IA test objects", () => {
  const result = psql(`
SELECT
  to_regclass('public."MarketplaceCommissionPolicy"') IS NULL
  AND to_regclass('public."MarketplaceCommissionApprovalAudit"') IS NULL
  AND to_regclass('public."MarketplaceCommissionApprovalProofNonce"') IS NULL
  ;
`);

  assert.equal(result.status, 0);
  assert.equal(result.stdout.trim(), "t");
});

test("PostgreSQL rejects owner deactivated after proof issuance", async () => {
  const f = fixture({ databaseActive: false });
  const result = await f.invoke();

  assert.equal(result.statusCode, 503);
  assert.notEqual(result.body?.status, "APPROVED");
  assert.equal(f.counts.queries, 1);
});

test("PostgreSQL rejects owner demoted after proof issuance", async () => {
  const f = fixture({
    databaseRole: "PLATFORM_ADMIN",
  });
  const result = await f.invoke();

  assert.equal(result.statusCode, 503);
  assert.notEqual(result.body?.status, "APPROVED");
  assert.equal(f.counts.queries, 1);
});

test("RS256 chain rejects HS256 before PostgreSQL", async () => {
  const f = fixture({ tokenMode: "HS256" });
  const result = await f.invoke();

  assert.equal(result.statusCode, 503);
  assert.notEqual(result.body?.status, "APPROVED");
  assert.equal(f.counts.queries, 0);
});
