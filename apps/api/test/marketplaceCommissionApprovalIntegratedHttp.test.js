"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");
const jwt = require("jsonwebtoken");

const SECRET =
  "fictional-approval-integration-secret-for-tests";

process.env.PLATFORM_JWT_SECRET = SECRET;

const databaseModule = require.resolve("../src/config/database");

const users = new Map([
  ["owner-1", {
    id: "owner-1",
    role: "PLATFORM_OWNER",
    isActive: true,
  }],
  ["owner-2", {
    id: "owner-2",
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

require.cache[databaseModule] = {
  id: databaseModule,
  filename: databaseModule,
  loaded: true,
  exports: {
    platformUser: {
      async findFirst({ where }) {
        const record = users.get(where.id);
        return record?.isActive
          ? { ...record }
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

const queries = [];

const transactionProvider = {
  async $transaction(callback) {
    return callback({
      async $queryRaw(strings, ...parameters) {
        const sql = strings.join("?");

        queries.push({ sql, parameters });

        if (!sql.includes("marketplaceApproveCommissionPolicy")) {
          throw new Error("UNEXPECTED_QUERY");
        }

        const [policyId, actorId] = parameters;
        const current = users.get(actorId);

        if (
          !current ||
          current.role !== "PLATFORM_OWNER" ||
          current.isActive !== true
        ) {
          throw new Error("AUTHORITY_DENIED");
        }

        return [{ policyId }];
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

async function post({
  token,
  body = {
    effectiveFrom: "2030-01-01T00:00:00.000Z",
  },
  policyId = "policy-1",
} = {}) {
  const headers = {
    "content-type": "application/json",
  };

  if (token !== undefined) {
    headers.authorization = `Bearer ${token}`;
  }

  const response = await fetch(
    `${baseUrl}/approval/${policyId}/approve`,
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

test("authenticated owner reaches executor with own identity", async () => {
  const before = queries.length;

  const result = await post({
    token: sign("owner-1"),
  });

  assert.equal(result.status, 200);
  assert.equal(result.body.status, "APPROVED");
  assert.equal(queries.length, before + 1);

  assert.deepEqual(
    queries.at(-1).parameters.slice(0, 2),
    ["policy-1", "owner-1"]
  );
});

test("another owner uses their own identity", async () => {
  const result = await post({
    token: sign("owner-2"),
  });

  assert.equal(result.status, 200);
  assert.equal(queries.at(-1).parameters[1], "owner-2");
});

test("missing authentication never reaches executor", async () => {
  const before = queries.length;
  const result = await post();

  assert.equal(result.status, 401);
  assert.equal(queries.length, before);
});

test("platform admin cannot reach executor", async () => {
  const before = queries.length;

  const result = await post({
    token: sign("admin-1"),
  });

  assert.equal(result.status, 403);
  assert.equal(queries.length, before);
});

test("inactive owner cannot reach executor", async () => {
  const before = queries.length;

  const result = await post({
    token: sign("inactive-1"),
  });

  assert.equal(result.status, 401);
  assert.equal(queries.length, before);
});

test("JWT role spoofing cannot override database role", async () => {
  const before = queries.length;

  const result = await post({
    token: sign("admin-1", {
      role: "PLATFORM_OWNER",
    }),
  });

  assert.equal(result.status, 403);
  assert.equal(queries.length, before);
});

test("client-supplied approver is blocked", async () => {
  const before = queries.length;

  const result = await post({
    token: sign("owner-1"),
    body: {
      effectiveFrom: "2030-01-01T00:00:00.000Z",
      approvedByPlatformUserId: "owner-2",
    },
  });

  assert.equal(result.status, 403);
  assert.equal(queries.length, before);
});

test("client cannot change commission rate at approval", async () => {
  const before = queries.length;

  const result = await post({
    token: sign("owner-1"),
    body: {
      effectiveFrom: "2030-01-01T00:00:00.000Z",
      rateBps: 9999,
    },
  });

  assert.equal(result.status, 400);
  assert.equal(queries.length, before);
});

test("role change before request prevents execution", async () => {
  const original = users.get("owner-1");

  users.set("owner-1", {
    ...original,
    role: "PLATFORM_ADMIN",
  });

  try {
    const before = queries.length;

    const result = await post({
      token: sign("owner-1"),
    });

    assert.equal(result.status, 403);
    assert.equal(queries.length, before);
  } finally {
    users.set("owner-1", original);
  }
});

test("database rejection never returns approval success", async () => {
  const original = users.get("owner-1");

  const overridden = {
    ...original,
    isActive: true,
  };

  users.set("owner-1", overridden);

  const previous = transactionProvider.$transaction;

  transactionProvider.$transaction = async () => {
    throw new Error("SIMULATED_DATABASE_FAILURE");
  };

  try {
    const result = await post({
      token: sign("owner-1"),
    });

    assert.equal(result.status, 503);
    assert.equal(
      result.body.code,
      "MARKETPLACE_COMMISSION_APPROVAL_FAILED"
    );
  } finally {
    transactionProvider.$transaction = previous;
    users.set("owner-1", original);
  }
});
