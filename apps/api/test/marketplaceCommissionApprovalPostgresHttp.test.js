"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const { execFileSync } = require("node:child_process");
const express = require("express");
const jwt = require("jsonwebtoken");

const SECRET =
  "fictional-storvex-postgres-http-test-secret";

process.env.PLATFORM_JWT_SECRET = SECRET;

const DB = "storvex_marketplace_security_test";
const ROLE = "storvex_marketplace_approval_executor";

const migration = fs.readFileSync(
  "apps/api/prisma/migrations/20261029143000_marketplace_commission_policy/migration.sql",
  "utf8"
);

const protectedSql = fs.readFileSync(
  "apps/api/src/modules/marketplace/marketplaceCommissionProtectedApprovalDraft.sql",
  "utf8"
);

const users = new Map([
  ["owner-1", {
    id: "owner-1",
    role: "PLATFORM_OWNER",
    isActive: true,
  }],
  ["admin-1", {
    id: "admin-1",
    role: "PLATFORM_ADMIN",
    isActive: true,
  }],
  ["inactive-1", {
    id: "inactive-1",
    role: "PLATFORM_OWNER",
    isActive: false,
  }],
]);

const databaseModule = require.resolve("../src/config/database");

require.cache[databaseModule] = {
  id: databaseModule,
  filename: databaseModule,
  loaded: true,
  exports: {
    platformUser: {
      async findFirst({ where }) {
        const user = users.get(where.id);
        return user?.isActive === true
          ? { ...user }
          : null;
      },
    },
  },
};

const {
  requirePlatformAuth,
  requirePlatformRole,
} = require("../src/modules/platform/platform.auth.middleware");

const {
  requireMarketplaceCommissionApprovalOwner,
} = require("../src/modules/marketplace/marketplaceCommissionApprovalAccess");

const {
  createMarketplaceCommissionApprovalHandler,
} = require("../src/modules/marketplace/marketplaceCommissionApprovalHandler");

const ID = /^[A-Za-z0-9_-]{1,128}$/;
let postgresCalls = 0;

function postgresApproval(policyId, actorId, effectiveFrom) {
  if (
    !ID.test(policyId) ||
    !ID.test(actorId) ||
    !(effectiveFrom instanceof Date) ||
    !Number.isFinite(effectiveFrom.getTime())
  ) {
    throw new Error("TEST_PARAMETER_INVALID");
  }

  // All values used in this test's constructed SQL are
  // independently restricted to safe test identifiers
  // or canonical UTC timestamps. This is NOT a
  // production SQL parameter-binding implementation.
  const date = effectiveFrom.toISOString();

  const sql = `
BEGIN;
SET LOCAL statement_timeout = '25s';
SET LOCAL lock_timeout = '3s';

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

INSERT INTO public."Tenant" VALUES ('seller-test');

INSERT INTO public.platform_users
VALUES
  ('owner-1', 'PLATFORM_OWNER', true),
  ('admin-1', 'PLATFORM_ADMIN', true),
  ('inactive-1', 'PLATFORM_OWNER', false);

${migration}

${protectedSql}

INSERT INTO public."MarketplaceCommissionPolicy" (
  "id", "tenantId", "version", "rateBps"
) VALUES (
  'policy-1', 'seller-test', 1, 250
);

GRANT EXECUTE ON FUNCTION
  public."marketplaceApproveCommissionPolicy"(
    text, text, timestamp(3)
  )
TO storvex_marketplace_approval_executor;

SET LOCAL ROLE storvex_marketplace_approval_executor;

SELECT public."marketplaceApproveCommissionPolicy"(
  '${policyId}',
  '${actorId}',
  '${date}'::timestamp(3)
);

RESET ROLE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public."MarketplaceCommissionPolicy" p
    JOIN public."MarketplaceCommissionApprovalAudit" a
      ON a."policyId" = p."id"
    WHERE p."id" = '${policyId}'
      AND p."status" = 'APPROVED'
      AND p."rateBps" = 250
      AND p."approvedByPlatformUserId" = '${actorId}'
      AND a."rateBps" = p."rateBps"
      AND a."approvedAt" = p."approvedAt"
      AND a."effectiveFrom" = p."effectiveFrom"
  ) THEN
    RAISE EXCEPTION 'APPROVAL_AUDIT_INTEGRATION_FAILED';
  END IF;

  RAISE NOTICE 'PASS: Real policy approval and audit match';
END;
$$;

ROLLBACK;
`;

  postgresCalls += 1;

  const output = execFileSync(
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
      maxBuffer: 1024 * 1024,
    }
  );

  // psql output includes the returned policy identifier.
  if (!output.split("\n").includes(policyId)) {
    throw new Error("POSTGRES_APPROVAL_RESULT_MISSING");
  }

  return [{ policyId }];
}

const transactionProvider = {
  async $transaction(callback) {
    return callback({
      async $queryRaw(strings, ...parameters) {
        const query = strings.join("?");

        if (
          !query.includes(
            'public."marketplaceApproveCommissionPolicy"'
          ) ||
          parameters.length !== 3
        ) {
          throw new Error("UNEXPECTED_APPROVAL_QUERY");
        }

        return postgresApproval(...parameters);
      },
    });
  },
};

const app = express();
app.disable("x-powered-by");
app.use(express.json());

app.post(
  "/approval/:policyId/approve",
  requirePlatformAuth,
  requirePlatformRole("PLATFORM_OWNER"),
  requireMarketplaceCommissionApprovalOwner,
  createMarketplaceCommissionApprovalHandler({
    transactionProvider,
  })
);

let server;
let baseUrl;

test.before(async () => {
  server = http.createServer(app);

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  if (server) {
    await new Promise((resolve, reject) => {
      server.close(error =>
        error ? reject(error) : resolve()
      );
    });
  }

  delete require.cache[databaseModule];
});

function sign(userId, overrides = {}) {
  return jwt.sign({
    sub: userId,
    userId,
    scope: "PLATFORM",
    tokenType: "PLATFORM_ACCESS",
    ...overrides,
  }, SECRET, { expiresIn: "5m" });
}

async function post(token, body = {
  effectiveFrom: "2030-01-01T00:00:00.000Z",
}) {
  const headers = {
    "content-type": "application/json",
  };

  if (token) {
    headers.authorization = `Bearer ${token}`;
  }

  const response = await fetch(
    `${baseUrl}/approval/policy-1/approve`,
    {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    }
  );

  return {
    status: response.status,
    body: await response.json(),
  };
}

test("authenticated owner approves through real PostgreSQL", async () => {
  const before = postgresCalls;

  const result = await post(sign("owner-1"));

  assert.equal(result.status, 200);
  assert.equal(result.body.policyId, "policy-1");
  assert.equal(result.body.status, "APPROVED");
  assert.equal(postgresCalls, before + 1);
});

test("platform admin never reaches PostgreSQL", async () => {
  const before = postgresCalls;

  const result = await post(sign("admin-1"));

  assert.equal(result.status, 403);
  assert.equal(postgresCalls, before);
});

test("inactive owner never reaches PostgreSQL", async () => {
  const before = postgresCalls;

  const result = await post(sign("inactive-1"));

  assert.equal(result.status, 401);
  assert.equal(postgresCalls, before);
});

test("client cannot impersonate another platform owner", async () => {
  const before = postgresCalls;

  const result = await post(sign("owner-1"), {
    effectiveFrom: "2030-01-01T00:00:00.000Z",
    approvedByPlatformUserId: "another-owner",
  });

  assert.equal(result.status, 403);
  assert.equal(postgresCalls, before);
});

test("invalid JWT never reaches PostgreSQL", async () => {
  const before = postgresCalls;

  const result = await post(
    jwt.sign({
      sub: "owner-1",
      scope: "PLATFORM",
      tokenType: "PLATFORM_ACCESS",
    }, "incorrect-secret")
  );

  assert.equal(result.status, 401);
  assert.equal(postgresCalls, before);
});
