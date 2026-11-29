"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");
const jwt = require("jsonwebtoken");

const TEST_SECRET =
  "fictional-marketplace-http-boundary-secret-not-for-production";
const originalApprovalEnabled =
  process.env.STORVEX_COMMISSION_APPROVAL_HTTP_ENABLED;

process.env.PLATFORM_JWT_SECRET = TEST_SECRET;
process.env.STORVEX_COMMISSION_APPROVAL_HTTP_ENABLED = "false";

// Replace database access before loading platform auth middleware.
// This test never connects to PostgreSQL.
const databaseModule = require.resolve("../src/config/database");

const users = new Map([
  ["owner-1", {
    id: "owner-1",
    role: "PLATFORM_OWNER",
    isActive: true,
  }],
  ["owner-inactive", {
    id: "owner-inactive",
    role: "PLATFORM_OWNER",
    isActive: false,
  }],
  ["admin-1", {
    id: "admin-1",
    role: "PLATFORM_ADMIN",
    isActive: true,
  }],
  ["support-1", {
    id: "support-1",
    role: "PLATFORM_SUPPORT",
    isActive: true,
  }],
]);

const reads = [];

require.cache[databaseModule] = {
  id: databaseModule,
  filename: databaseModule,
  loaded: true,
  exports: {
    platformUser: {
      async findFirst({ where }) {
        reads.push(where.id);
        const user = users.get(where.id);
        return user?.isActive === true ? { ...user } : null;
      },
    },
  },
};

const router = require(
  "../src/modules/marketplace/marketplaceCommissionApproval.routes"
);

function sign(userId, overrides = {}) {
  return jwt.sign({
    sub: userId,
    userId,
    scope: "PLATFORM",
    tokenType: "PLATFORM_ACCESS",
    ...overrides,
  }, TEST_SECRET, {
    expiresIn: "5m",
  });
}

const app = express();
app.disable("x-powered-by");
app.use(express.json());
app.use("/approval", router);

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
    await new Promise((resolve, reject) =>
      server.close(error => error ? reject(error) : resolve())
    );
  }
  delete require.cache[databaseModule];
  if (originalApprovalEnabled === undefined) {
    delete process.env.STORVEX_COMMISSION_APPROVAL_HTTP_ENABLED;
  } else {
    process.env.STORVEX_COMMISSION_APPROVAL_HTTP_ENABLED = originalApprovalEnabled;
  }
});

async function request({
  token,
  body = {},
  policyId = "policy-1",
  authorization,
} = {}) {
  const headers = { "content-type": "application/json" };

  if (authorization !== undefined) {
    headers.authorization = authorization;
  } else if (token !== undefined) {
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
    cache: response.headers.get("cache-control"),
  };
}

test("missing token is rejected", async () => {
  const result = await request();
  assert.equal(result.status, 401);
  assert.equal(result.body.code, "PLATFORM_TOKEN_REQUIRED");
});

test("forged JWT signature is rejected", async () => {
  const token = jwt.sign({
    sub: "owner-1",
    scope: "PLATFORM",
    tokenType: "PLATFORM_ACCESS",
  }, "wrong-secret");

  const result = await request({ token });
  assert.equal(result.status, 401);
  assert.equal(result.body.code, "PLATFORM_TOKEN_INVALID");
});

test("business-scoped JWT cannot approve", async () => {
  const result = await request({
    token: sign("owner-1", { scope: "BUSINESS" }),
  });

  assert.equal(result.status, 403);
  assert.equal(result.body.code, "PLATFORM_TOKEN_SCOPE_INVALID");
});

test("expired token is rejected", async () => {
  const token = jwt.sign({
    sub: "owner-1",
    scope: "PLATFORM",
    tokenType: "PLATFORM_ACCESS",
    exp: Math.floor(Date.now() / 1000) - 60,
  }, TEST_SECRET);

  const result = await request({ token });
  assert.equal(result.status, 401);
});

test("platform admin cannot approve", async () => {
  const result = await request({ token: sign("admin-1") });
  assert.equal(result.status, 403);
  assert.equal(result.body.code, "PLATFORM_ROLE_DENIED");
});

test("platform support cannot approve", async () => {
  const result = await request({ token: sign("support-1") });
  assert.equal(result.status, 403);
});

test("inactive platform owner is rejected", async () => {
  const result = await request({
    token: sign("owner-inactive"),
  });

  assert.equal(result.status, 401);
  assert.equal(result.body.code, "PLATFORM_USER_NOT_ALLOWED");
});

test("unknown platform user is rejected", async () => {
  const result = await request({
    token: sign("nonexistent-owner"),
  });

  assert.equal(result.status, 401);
});

test("JWT role cannot override current database role", async () => {
  const result = await request({
    token: sign("admin-1", { role: "PLATFORM_OWNER" }),
  });

  assert.equal(result.status, 403);
  assert.equal(result.body.code, "PLATFORM_ROLE_DENIED");
});

test("client cannot impersonate another approver", async () => {
  const result = await request({
    token: sign("owner-1"),
    body: {
      approvedByPlatformUserId: "another-owner",
    },
  });

  assert.equal(result.status, 403);
  assert.equal(
    result.body.code,
    "MARKETPLACE_COMMISSION_APPROVER_NOT_CLIENT_CONTROLLED"
  );
});

test("matching client approver is still rejected", async () => {
  const result = await request({
    token: sign("owner-1"),
    body: {
      approvedByPlatformUserId: "owner-1",
    },
  });

  assert.equal(result.status, 403);
});

test("valid authenticated owner cannot activate approval", async () => {
  const result = await request({
    token: sign("owner-1"),
  });

  assert.equal(result.status, 503);
  assert.equal(
    result.body.code,
    "MARKETPLACE_COMMISSION_APPROVAL_NOT_ENABLED"
  );
  assert.equal(result.cache, "no-store");
});

test("disabled approval route fails closed before policy parsing", async () => {
  const result = await request({
    token: sign("owner-1"),
    policyId: "invalid%20id",
  });

  assert.equal(result.status, 503);
  assert.equal(
    result.body.code,
    "MARKETPLACE_COMMISSION_APPROVAL_NOT_ENABLED"
  );
});

test("authentication rechecks current staff status", async () => {
  const token = sign("owner-1");
  const before = reads.length;

  const first = await request({ token });
  const second = await request({ token });

  assert.equal(first.status, 503);
  assert.equal(second.status, 503);
  assert.deepEqual(
    reads.slice(before),
    ["owner-1", "owner-1"]
  );
});
