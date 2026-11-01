"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { spawn, spawnSync } = require("node:child_process");
const { randomBytes, createHash } = require("node:crypto");
const { createApprovalProofV2 } = require("../src/modules/marketplace/marketplaceCommissionApprovalProofV2");
const { createMarketplaceServiceAuthentication } = require("../src/isolated/marketplaceServiceAuthentication");

const root = process.env.STORVEX_BE02_DISPOSABLE_ROOT;
const port = process.env.STORVEX_BE02_TEST_PORT;
const admin = process.env.STORVEX_BE02_TEST_USER;
const database = "be02_worker_tls_test";
if (process.env.STORVEX_BE02_DISPOSABLE !== "yes" || !root || !port || !admin ||
    !fs.existsSync(path.join(root, "server.crt")) ||
    !fs.existsSync(path.join(root, "server.key"))) {
  throw new Error("BE02_DISPOSABLE_TLS_CLUSTER_REQUIRED");
}
const role = "storvex_marketplace_approval_executor";
const password = randomBytes(32).toString("hex");
const proofKey = randomBytes(32);
const serviceKey = randomBytes(32);
const actorId = "owner-worker-tls";
const tenantId = "tenant-worker-tls";
const base = "apps/api/src/modules/marketplace/";
const read = name => fs.readFileSync(name, "utf8");

function psql(sql) {
  const r = spawnSync("psql", ["-X", "-w", "-h", path.join(root, "socket"),
    "-p", port, "-U", admin, "-d", database,
    "-At", "-v", "ON_ERROR_STOP=1", "-P", "pager=off"],
    { input: sql, encoding: "utf8", timeout: 30000, maxBuffer: 3 * 1024 * 1024 });
  assert.equal(r.status, 0, `Database setup/assertion failed: ${r.stderr}`);
  return r.stdout.trim();
}
function post(socketPath, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ socketPath, agent: false,
      path: "/internal/commission/execute-approval", method: "POST",
      headers: { "Content-Type": "application/json" } }, res => {
      const parts = [];
      res.on("data", part => parts.push(part));
      res.on("end", () => resolve({ status: res.statusCode,
        data: Buffer.concat(parts).toString("utf8") }));
    });
    req.on("error", reject);
    req.end(JSON.stringify(body));
  });
}
function signedRequest(signer, policyId, tenant = tenantId) {
  const effectiveFrom = new Date(Date.now() + 86400000).toISOString();
  const proof = createApprovalProofV2({ actorId, tenantId: tenant, policyId,
    effectiveFrom, signingKey: proofKey });
  const payload = {
    actor: { platformUserId: actorId, role: "PLATFORM_OWNER",
      transactionRevalidationRequired: true, approvalAuthorized: false },
    expectedTenantId: tenant, policyId, effectiveFrom, proof,
  };
  const digest = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  return { request: signer.sign({ operation: "execute-approval", payloadDigest: digest }), payload };
}
async function awaitSocket(socketPath, worker) {
  for (let i = 0; i < 150; i++) {
    if (worker.exitCode !== null) throw new Error("ISOLATED_WORKER_EXITED_BEFORE_READY");
    if (fs.existsSync(socketPath)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error("ISOLATED_WORKER_SOCKET_NOT_READY");
}

test("actual isolated Node worker → Prisma TLS verify-full → restricted V2 PostgreSQL", { timeout: 90000 }, async () => {
  const setup = `
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;
CREATE ROLE storvex_marketplace_policy_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
CREATE ROLE ${role} LOGIN PASSWORD '${password}' NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
CREATE TABLE public."Tenant" (id text PRIMARY KEY);
CREATE TABLE public.platform_users (id text PRIMARY KEY, role text NOT NULL, "isActive" boolean NOT NULL);
INSERT INTO public."Tenant" VALUES ('${tenantId}'), ('other-worker-tls');
INSERT INTO public.platform_users VALUES ('${actorId}', 'PLATFORM_OWNER', true);
${read("apps/api/prisma/migrations/20261029143000_marketplace_commission_policy/migration.sql")}
${read(base + "marketplaceCommissionProtectedApprovalDraft.sql")}
${read(base + "marketplaceCommissionApprovalProofGateDraft.sql")}
${read(base + "marketplaceCommissionApprovalProofGateV2Draft.sql")}
INSERT INTO public."MarketplaceCommissionPolicy" ("id","tenantId","version","rateBps") VALUES
 ('policy-worker-ok','${tenantId}',1,250),
 ('policy-worker-wrong','${tenantId}',2,250),
 ('policy-worker-revoked','${tenantId}',3,250);
INSERT INTO public."MarketplaceCommissionApprovalProofKey" ("id","keyBytes") VALUES (1, decode('${proofKey.toString("hex")}','hex'));
GRANT EXECUTE ON FUNCTION public."marketplaceApproveCommissionPolicyWithProofV2"(text,text,text,timestamp(3),text,bigint,text) TO ${role};`;
  psql(setup);

  const socketDir = path.join(root, "private");
  const nonceDir = path.join(root, "nonces");
  fs.mkdirSync(socketDir, { mode: 0o700 });
  fs.mkdirSync(nonceDir, { mode: 0o700 });
  const socketPath = path.join(socketDir, "executor.sock");
  const databaseUrl = `postgresql://${role}:${password}@localhost:${port}/${database}?sslmode=verify-full`;
  const applicationUrl = `postgresql://ordinary_identity:unused@localhost:${port}/${database}`;
  const workerPath = path.resolve("apps/api/src/isolated/commissionFinancialExecutorWorker.js");
  const worker = spawn(process.execPath, [workerPath], {
    cwd: root,
    env: {
      PATH: process.env.PATH, HOME: root, NODE_ENV: "test",
      PGSSLROOTCERT: path.join(root, "server.crt"),
      STORVEX_EXECUTOR_ENABLED: "local-test-only",
      MARKETPLACE_FINANCIAL_DATABASE_URL: databaseUrl,
      STORVEX_APPLICATION_DB_IDENTITY: applicationUrl,
      STORVEX_EXECUTOR_SOCKET: socketPath,
      STORVEX_EXECUTOR_NONCE_DIR: nonceDir,
      STORVEX_EXECUTOR_SERVICE_KEY: serviceKey.toString("base64"),
    }, stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  worker.stderr.on("data", data => { stderr += data.toString().slice(0, 2048); });
  try {
    await awaitSocket(socketPath, worker);
    const signer = createMarketplaceServiceAuthentication({ signingKey: serviceKey,
      sender: "proof-authority", receiver: "financial-executor" });
    const invalid = signedRequest(signer, "policy-worker-wrong", "other-worker-tls");
    assert.equal((await post(socketPath, invalid)).status, 403,
      "wrong-tenant signed proof executed");
    assert.equal(psql(`SELECT "status" FROM public."MarketplaceCommissionPolicy" WHERE "id"='policy-worker-wrong';`), "DRAFT");
    const revoked = signedRequest(signer, "policy-worker-revoked");
    psql(`UPDATE public.platform_users SET "isActive"=false WHERE id='${actorId}';`);
    assert.equal((await post(socketPath, revoked)).status, 403,
      "revoked owner executed approval");
    psql(`UPDATE public.platform_users SET "isActive"=true WHERE id='${actorId}';`);
    const good = signedRequest(signer, "policy-worker-ok");
    const success = await post(socketPath, good);
    assert.equal(success.status, 200,
      `Actual Prisma/TLS restricted execution failed (${success.status}); worker ${stderr.trim()}`);
    assert.equal(JSON.parse(success.data).approvalRecorded, true);
    assert.equal((await post(socketPath, good)).status, 403, "replay succeeded");
    assert.equal(psql(`SELECT p."status", (SELECT count(*) FROM public."MarketplaceCommissionApprovalAudit" a WHERE a."policyId"=p."id") FROM public."MarketplaceCommissionPolicy" p WHERE p."id"='policy-worker-ok';`), "APPROVED|1");
    assert.equal(psql(`SELECT "status" FROM public."MarketplaceCommissionPolicy" WHERE "id"='policy-worker-revoked';`), "DRAFT");
  } finally {
    if (worker.exitCode === null) {
      worker.kill("SIGTERM");
      await Promise.race([
        new Promise(resolve => worker.once("exit", resolve)),
        new Promise(resolve => setTimeout(resolve, 3000)),
      ]);
      if (worker.exitCode === null) worker.kill("SIGKILL");
    }
  }
});
