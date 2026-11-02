"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const http = require("node:http");
const jwt = require("jsonwebtoken");
const { generateKeyPairSync } = require("node:crypto");

let role = "PLATFORM_OWNER";
let active = true;
let businessCalls = 0;
let unexpected = [];
const id = "be03-route-owner";

// Replace infrastructure before importing any application modules.
// No Prisma client or storage client is instantiated by these imports.
function inject(relative, exports) {
  const filename = require.resolve(relative);
  require.cache[filename] = {
    id: filename, filename, loaded: true, exports,
  };
}

const models = new Map();
const db = new Proxy({}, {
  get(_target, model) {
    if (!models.has(model)) {
      models.set(model, new Proxy({}, {
        get(_model, operation) {
          return async args => {
            if (model === "platformUser" && operation === "findFirst") {
              assert.equal(args.where.id, id);
              assert.equal(args.where.isActive, true);
              return active ? { id, role, isActive: true } : null;
            }
            businessCalls++;
            if (operation === "count") return 0;
            if (operation === "findMany" || operation === "groupBy") return [];
            if (model === "payment" && operation === "aggregate")
              return { _sum: { amount: 0 } };
            if (model === "supportAttachment" && operation === "findFirst")
              return {
                id: "fixture", fileUrl: "test/fixture.pdf",
                fileName: "fixture.pdf", fileType: "application/pdf",
                fileSize: 1,
              };
            unexpected.push(`${String(model)}.${String(operation)}`);
            throw new Error("UNEXPECTED_DATABASE_OPERATION");
          };
        },
      }));
    }
    return models.get(model);
  },
});
inject("../src/config/database", db);
inject("../src/modules/supportTickets/supportAttachmentStorage", {
  createSignedDownloadUrl: async () => {
    businessCalls++;
    return "https://example.invalid/test-download";
  },
  createSupportUploadUrl: async () => {
    unexpected.push("unexpected upload");
    throw new Error("UNEXPECTED_UPLOAD");
  },
});

const { configurePlatformJwtMigration } = require(
  "../src/modules/platform/platformJwtMigrationStartup"
);
const { getPlatformJwtMigrationState } = require(
  "../src/modules/platform/platformJwtMigrationState"
);

const mounts = [
  ["audit", "../src/modules/platform/platform.audit.routes", "/overview"],
  ["tenants", "../src/modules/platform/platform.tenants.routes", "/overview"],
  ["users", "../src/modules/platform/platform.users.routes", "/"],
  ["billing", "../src/modules/platform/platform.billing.routes", "/overview"],
  ["support", "../src/modules/platform/platform.support.routes", "/overview"],
  ["support/tickets", "../src/modules/supportTickets/platformSupportTickets.routes", "/overview"],
  ["support/attachments", "../src/modules/supportTickets/platformSupportAttachments.routes", "/fixture/download-url"],
];
const reads = mounts.map(([prefix,, suffix]) => `/api/platform/${prefix}${suffix}`);
const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
const privateKey = pair.privateKey.export({ format: "pem", type: "pkcs8" });
const publicKey = pair.publicKey.export({ format: "pem", type: "spki" });
let server;
let origin;

test.before(async () => {
  configurePlatformJwtMigration({
    enabled: true, mode: "rs256-only",
    issuer: {
      privateKey, kid: "be03-routes", issuer: "storvex-platform",
      audience: "storvex-platform-web", ttlSeconds: 300,
    },
    verifier: {
      publicKeys: { "be03-routes": publicKey },
      issuer: "storvex-platform", audience: "storvex-platform-web",
    },
  });
  const app = express();
  app.use(express.json());
  for (const [prefix, module] of mounts)
    app.use(`/api/platform/${prefix}`, require(module));
  server = http.createServer(app);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  origin = `http://127.0.0.1:${server.address().port}`;
});

test.beforeEach(() => {
  active = true;
  role = "PLATFORM_OWNER";
  businessCalls = 0;
  unexpected = [];
});
test.afterEach(() => assert.deepEqual(unexpected, []));
test.after(async () => {
  configurePlatformJwtMigration();
  if (server) await new Promise(resolve => server.close(resolve));
});

function token() {
  return getPlatformJwtMigrationState().issuer.sign({ id, isActive: true });
}
async function request(path, credential, method = "GET") {
  const response = await fetch(origin + path, {
    method,
    headers: credential ? { authorization: `Bearer ${credential}` } : {},
    signal: AbortSignal.timeout(5000),
  });
  const body = await response.json();
  return { status: response.status, body };
}

test("authorized roles reach each real business read controller", async () => {
  for (const allowed of ["PLATFORM_OWNER", "PLATFORM_ADMIN", "PLATFORM_SUPPORT"]) {
    role = allowed;
    for (const path of reads) {
      businessCalls = 0;
      const result = await request(path, token());
      assert.equal(result.status, 200, `${allowed} ${path}: ${JSON.stringify(result.body)}`);
      assert.ok(businessCalls > 0, `Controller was not reached: ${path}`);
    }
  }
});

test("missing invalid and expired credentials stop before business access", async () => {
  const expired = jwt.sign({
    sub: id, userId: id, scope: "PLATFORM", tokenType: "PLATFORM_ACCESS",
  }, privateKey, {
    algorithm: "RS256", keyid: "be03-routes",
    issuer: "storvex-platform", audience: "storvex-platform-web",
    expiresIn: -3600,
  });
  for (const credential of [null, "invalid.jwt.token", expired]) {
    for (const path of reads)
      assert.equal((await request(path, credential)).status, 401, path);
  }
  assert.equal(businessCalls, 0);
});

test("revoked account is rejected using a previously valid token", async () => {
  const credential = token();
  active = false;
  for (const path of reads)
    assert.equal((await request(path, credential)).status, 401, path);
  assert.equal(businessCalls, 0);
});

test("unrecognized role cannot access business reads or attachment upload", async () => {
  const credential = token();
  role = "PLATFORM_NONE";
  for (const path of reads)
    assert.equal((await request(path, credential)).status, 403, path);
  assert.equal((await request(
    "/api/platform/support/attachments/upload", credential, "POST"
  )).status, 403);
  assert.equal(businessCalls, 0);
});

test("demoted owner cannot execute owner-only administration", async () => {
  const credential = token();
  role = "PLATFORM_SUPPORT";
  for (const [method, path] of [
    ["POST", "/api/platform/users/"],
    ["PATCH", "/api/platform/users/fixture/role"],
    ["PATCH", "/api/platform/users/fixture/status"],
    ["PATCH", "/api/platform/users/fixture/password"],
    ["POST", "/api/platform/tenants/fixture/repair-owner"],
  ]) {
    assert.equal((await request(path, credential, method)).status, 403, path);
  }
  assert.equal(businessCalls, 0);
});
