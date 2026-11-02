"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const jwt = require("jsonwebtoken");

const {
  createMarketplaceCommissionProofAuthority,
} = require(
  "../src/modules/marketplace/marketplaceCommissionProofAuthority"
);

const {
  createMarketplaceCommissionProofApprovalHandler,
} = require(
  "../src/modules/marketplace/marketplaceCommissionProofApprovalHandler"
);

const {
  executeMarketplaceCommissionProofApproval,
} = require(
  "../src/modules/marketplace/marketplaceCommissionApprovalProofExecutor"
);

const DB = "storvex_marketplace_security_test";
const JWT_SECRET =
  "fictional-storvex-hb-jwt-secret-for-testing";
const KEY = Buffer.alloc(32, 0x48);

const migration = fs.readFileSync(
  "apps/api/prisma/migrations/20261029143000_marketplace_commission_policy/migration.sql",
  "utf8"
);

const protectedSql = fs.readFileSync(
  "apps/api/src/modules/marketplace/marketplaceCommissionProtectedApprovalDraft.sql",
  "utf8"
);

const gateSql = fs.readFileSync(
  "apps/api/src/modules/marketplace/marketplaceCommissionApprovalProofGateDraft.sql",
  "utf8"
);

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const HEX = /^[a-f0-9]{64}$/;
const NONCE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function psql(sql) {
  const run = spawnSync(
    "sudo",
    [
      "-n", "-u", "postgres",
      "psql", "-X", "-w",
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

  if (run.error) throw run.error;

  return {
    ok: run.status === 0,
    output: run.stdout || "",
    error: run.stderr || "",
  };
}

function executeInPostgres({
  actorId,
  policyId,
  effectiveFrom,
  proof,
  replayProbe = false,
}) {
  if (
    !ID.test(actorId) ||
    !ID.test(policyId) ||
    !(effectiveFrom instanceof Date) ||
    !Number.isFinite(effectiveFrom.getTime()) ||
    !NONCE.test(proof.nonce) ||
    !HEX.test(proof.signature) ||
    !Number.isSafeInteger(proof.expiresAt)
  ) {
    throw new Error("INVALID_TEST_SQL_PARAMETER");
  }

  const iso = effectiveFrom.toISOString();
  const keyHex = KEY.toString("hex");

  /*
   * This is a local, fixed-data test harness only.
   * Production SQL parameter binding remains in
   * marketplaceCommissionApprovalProofExecutor.js.
   *
   * The real SQL gate runs under the restricted
   * executor role inside this rollback-only transaction.
   */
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
END;
$roles$;

DO $roles$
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
VALUES ('seller-hb'), ('other-seller-hb');

INSERT INTO public.platform_users
VALUES ('owner-hb', 'PLATFORM_OWNER', true);

${migration}

${protectedSql}

${gateSql}

INSERT INTO public."MarketplaceCommissionPolicy" (
  "id", "tenantId", "version", "rateBps"
)
VALUES (
  'policy-hb', 'seller-hb', 1, 250
);

INSERT INTO public."MarketplaceCommissionApprovalProofKey" (
  "id", "keyBytes"
)
VALUES (1, decode('${keyHex}', 'hex'));

GRANT EXECUTE ON FUNCTION
  public."marketplaceApproveCommissionPolicyWithProof"(
    text, text, timestamp(3), text, bigint, text
  )
TO storvex_marketplace_approval_executor;

DO $$
BEGIN
  IF has_function_privilege(
    'storvex_marketplace_approval_executor',
    'public."marketplaceApproveCommissionPolicy"(text,text,timestamp without time zone)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'OLD_APPROVAL_FUNCTION_EXPOSED';
  END IF;
END;
$$;

SET LOCAL ROLE storvex_marketplace_approval_executor;

SELECT public."marketplaceApproveCommissionPolicyWithProof"(
  '${policyId}',
  '${actorId}',
  '${iso}'::timestamp(3),
  '${proof.nonce}',
  ${proof.expiresAt}::bigint,
  '${proof.signature}'
) AS "policyId";

${replayProbe ? `
DO $replay$
BEGIN
  BEGIN
    PERFORM public."marketplaceApproveCommissionPolicyWithProof"(
      '${policyId}',
      '${actorId}',
      '${iso}'::timestamp(3),
      '${proof.nonce}',
      ${proof.expiresAt}::bigint,
      '${proof.signature}'
    );

    RAISE EXCEPTION 'REPLAY_WAS_ACCEPTED'
      USING ERRCODE = 'P0001';
  EXCEPTION
    WHEN unique_violation THEN
      RAISE NOTICE 'PASS: Duplicate proof rejected';
  END;
END;
$replay$;
` : ""}

RESET ROLE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public."MarketplaceCommissionPolicy" p
    JOIN public."MarketplaceCommissionApprovalAudit" a
      ON a."policyId" = p.id
    JOIN public."MarketplaceCommissionApprovalProofNonce" n
      ON n."policyId" = p.id
    WHERE p.id = 'policy-hb'
      AND p."tenantId" = 'seller-hb'
      AND p.status = 'APPROVED'
      AND p."approvedByPlatformUserId" = 'owner-hb'
      AND p."rateBps" = 250
      AND a."rateBps" = 250
      AND a."approvedAt" = p."approvedAt"
      AND a."effectiveFrom" = p."effectiveFrom"
      AND n."actorId" = 'owner-hb'
      AND n.nonce = '${proof.nonce}'
  ) THEN
    RAISE EXCEPTION 'PROOF_APPROVAL_AUDIT_MISMATCH';
  END IF;

  RAISE NOTICE 'PASS: Protected approval, audit and nonce match';
END;
$$;

ROLLBACK;
`;

  const result = psql(sql);

  if (!result.ok) {
    throw new Error("PROTECTED_POSTGRES_APPROVAL_FAILED");
  }

  if (
    !result.output
      .split("\n")
      .map(line => line.trim())
      .includes(policyId)
  ) {
    throw new Error("PROTECTED_POSTGRES_RESULT_INVALID");
  }

  return [{ policyId }];
}

function fixture({
  corruptSignature = false,
  replayProbe = false,
} = {}) {
  const actorId = "owner-hb";
  const policyId = "policy-hb";
  const effectiveFrom =
    new Date(Date.now() + 86400000).toISOString();

  let dbCalls = 0;

  const authority =
    createMarketplaceCommissionProofAuthority({
      platformJwtSecret: JWT_SECRET,
      proofSigningKey: KEY,
      reader: {
        platformUser: {
          async findUnique({ where }) {
            assert.equal(where.id, actorId);
            return {
              id: actorId,
              role: "PLATFORM_OWNER",
              isActive: true,
            };
          },
        },
        marketplaceCommissionPolicy: {
          async findUnique({ where }) {
            assert.equal(where.id, policyId);
            return {
              id: policyId,
              tenantId: "seller-hb",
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
          const query = strings.join("?");

          assert.match(
            query,
            /marketplaceApproveCommissionPolicyWithProof/
          );
          assert.equal(args.length, 6);

          dbCalls++;

          return executeInPostgres({
            policyId: args[0],
            actorId: args[1],
            effectiveFrom: args[2],
            proof: {
              nonce: args[3],
              expiresAt: Number(args[4]),
              signature: args[5],
            },
            replayProbe,
          });
        },
      });
    },
  };

  const proofAuthority = {
    async issueApprovalProof(input) {
      const proof =
        await authority.issueApprovalProof(input);

      if (!corruptSignature) return proof;

      return {
        ...proof,
        signature:
          (proof.signature[0] === "a" ? "b" : "a") +
          proof.signature.slice(1),
      };
    },
  };

  const handler =
    createMarketplaceCommissionProofApprovalHandler({
      transactionProvider,
      proofAuthority,
      execute: executeMarketplaceCommissionProofApproval,
    });

  async function invoke() {
    const token = jwt.sign(
      {
        sub: actorId,
        userId: actorId,
        scope: "PLATFORM",
        tokenType: "PLATFORM_ACCESS",
      },
      JWT_SECRET,
      { algorithm: "HS256", expiresIn: "5m" }
    );

    const req = {
      headers: {
        authorization: `Bearer ${token}`,
      },
      params: { policyId },
      body: { effectiveFrom },
      platformUser: {
        id: actorId,
        role: "PLATFORM_OWNER",
        isActive: true,
      },
      marketplaceCommissionApprovalActor: {
        platformUserId: actorId,
        role: "PLATFORM_OWNER",
        transactionRevalidationRequired: true,
        approvalAuthorized: false,
      },
    };

    const res = {
      statusCode: 200,
      payload: null,
      set() { return this; },
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(value) {
        this.payload = value;
        return this;
      },
    };

    await handler(req, res);
    return res;
  }

  return {
    invoke,
    getDatabaseCalls: () => dbCalls,
  };
}

test("real signed approval reaches protected PostgreSQL gate", async () => {
  const f = fixture();
  const result = await f.invoke();

  assert.equal(result.statusCode, 200);
  assert.equal(result.payload.status, "APPROVED");
  assert.equal(result.payload.policyId, "policy-hb");
  assert.equal(f.getDatabaseCalls(), 1);
});

test("invalid signed proof is rejected by PostgreSQL", async () => {
  const f = fixture({ corruptSignature: true });
  const result = await f.invoke();

  assert.equal(result.statusCode, 503);
  assert.equal(f.getDatabaseCalls(), 1);
  assert.notEqual(result.payload.status, "APPROVED");
});

test("approval test database remains clean", () => {
  const result = psql(`
SELECT
  to_regclass('public."MarketplaceCommissionPolicy"') IS NULL
  AND to_regclass('public."MarketplaceCommissionApprovalProofNonce"') IS NULL
  AND to_regclass('public."MarketplaceCommissionApprovalAudit"') IS NULL
  AND NOT EXISTS (
    SELECT 1
    FROM pg_roles
    WHERE rolname IN (
      'storvex_marketplace_policy_owner',
      'storvex_marketplace_approval_executor'
    )
      AND (
        rolcanlogin
        OR rolsuper
        OR rolbypassrls
        OR rolcreatedb
        OR rolcreaterole
      )
  );
`);

  assert.equal(result.ok, true);
  assert.equal(result.output.trim(), "t");
});

test("PostgreSQL rejects a second use of the same proof", async () => {
  const f = fixture({ replayProbe: true });
  const result = await f.invoke();

  assert.equal(result.statusCode, 200);
  assert.equal(result.payload.policyId, "policy-hb");
  assert.equal(f.getDatabaseCalls(), 1);
});
