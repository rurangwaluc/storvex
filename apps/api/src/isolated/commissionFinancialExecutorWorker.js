"use strict";

/* Dedicated, fail-closed executor process. Not mounted by the public API. */
const fs = require("node:fs");
const path = require("node:path");
const { createRestrictedCommissionFinancialExecutorService } =
  require("./commissionFinancialExecutorService");
const { ROLES, validateRuntimeCredentials } =
  require("./marketplaceRuntimeRoles");

const KEY = /^[A-Za-z0-9+/]{43}=$/;
const SECRET_FIELDS = Object.freeze([
  "PLATFORM_JWT_PRIVATE_KEY", "PLATFORM_JWT_SECRET", "JWT_SECRET",
  "ACCESS_TOKEN_SECRET", "AUTH_SECRET", "BETTER_AUTH_SECRET",
  "MARKETPLACE_APPROVAL_PROOF_KEY", "PLATFORM_JWT_PUBLIC_KEYS",
  "DATABASE_URL", "DIRECT_URL", "SHADOW_DATABASE_URL",
  "REDIS_URL", "FLUTTERWAVE_SECRET_KEY", "FLUTTERWAVE_ENCRYPTION_KEY",
  "RESEND_API_KEY",
]);
function deny() { throw new Error("MARKETPLACE_EXECUTOR_BOOT_DENIED"); }
function parseKey(encoded) {
  if (typeof encoded !== "string" || !KEY.test(encoded)) deny();
  const buffer = Buffer.from(encoded, "base64");
  if (buffer.length !== 32 || buffer.toString("base64") !== encoded) deny();
  return buffer;
}
function checkDirectory(directory) {
  if (typeof directory !== "string" || !path.isAbsolute(directory)) deny();
  const st = fs.lstatSync(directory);
  if (!st.isDirectory() || st.isSymbolicLink() ||
      (st.mode & 0o777) !== 0o700 || st.uid !== process.getuid()) deny();
}
function prepareExecutorConfiguration(env) {
  if (!env || typeof env !== "object" || Array.isArray(env)) deny();
  for (const name of SECRET_FIELDS) if (env[name] !== undefined) deny();
  const isolated = {
    MARKETPLACE_FINANCIAL_DATABASE_URL: env.MARKETPLACE_FINANCIAL_DATABASE_URL,
  };
  validateRuntimeCredentials(ROLES.FINANCIAL_EXECUTOR, isolated);
  if (env.STORVEX_EXECUTOR_ENABLED !== "local-test-only") deny();
  const applicationUrl = env.STORVEX_APPLICATION_DB_IDENTITY;
  if (typeof applicationUrl !== "string") deny();
  const socketPath = env.STORVEX_EXECUTOR_SOCKET;
  if (typeof socketPath !== "string" || !path.isAbsolute(socketPath) ||
      socketPath.length > 100) deny();
  const nonceDirectory = env.STORVEX_EXECUTOR_NONCE_DIR;
  checkDirectory(nonceDirectory);
  checkDirectory(path.dirname(socketPath));
  const signingKey = parseKey(env.STORVEX_EXECUTOR_SERVICE_KEY);
  const previous = env.STORVEX_EXECUTOR_PREVIOUS_SERVICE_KEY;
  const previousKey = previous === undefined ? null : parseKey(previous);
  if (previousKey && previousKey.equals(signingKey)) deny();
  return Object.freeze({
    environment: isolated, applicationUrl, socketPath,
    nonceDirectory, signingKey,
    verificationKeys: previousKey ? [previousKey] : undefined,
  });
}
async function start({ environment = process.env, PrismaClientClass } = {}) {
  const config = prepareExecutorConfiguration(environment);
  if (typeof PrismaClientClass !== "function") deny();
  const service = createRestrictedCommissionFinancialExecutorService({
    ...config, PrismaClientClass,
  });
  try { await service.listen(); }
  catch (error) { await service.close(); throw error; }
  return service;
}
if (require.main === module) {
  (async () => {
    // Only an explicitly enabled local acceptance process may listen.
    // Production release must introduce independently approved process controls.
    // Reject inherited application secrets before loading dependencies.
    prepareExecutorConfiguration(process.env);

    // Prisma's generated client may read the ordinary API .env.
    // Empty sentinels prevent dotenv from populating these names.
    // Any overwrite or newly introduced forbidden name fails closed.
    const sentinels = [...SECRET_FIELDS];
    for (const name of sentinels) {
      if (process.env[name] !== undefined) deny();
      process.env[name] = "";
    }

    // Install signal handlers before potentially slow Prisma loading.
    // A shutdown request during startup is remembered and processed
    // once the restricted service has been initialized.
    let shutdownRequested = false;
    let service = null;
    let closePromise = null;

    const close = () => {
      if (closePromise) return closePromise;

      shutdownRequested = true;

      if (!service) return Promise.resolve();

      closePromise = service.close().then(
        () => { process.exitCode = 0; },
        () => { process.exitCode = 1; }
      );

      return closePromise;
    };

    process.on("SIGTERM", () => { void close(); });
    process.on("SIGINT", () => { void close(); });

    let PrismaClient;
    try {
      ({ PrismaClient } = require("@prisma/client"));

      for (const name of sentinels) {
        if (process.env[name] !== "") deny();
      }
    } finally {
      for (const name of sentinels) {
        delete process.env[name];
      }
    }

    // Revalidate after the dependency has loaded.
    prepareExecutorConfiguration(process.env);
    // Register signal handlers before startup completes. The socket may
    // become visible before service.listen() resolves.
    if (shutdownRequested) {
      process.exitCode = 0;
      return;
    }

    service = await start({ PrismaClientClass: PrismaClient });

    if (shutdownRequested) {
      await close();
    }
  })().catch(() => {
    // No secrets, connection URLs or auth payloads in errors.
    process.stderr.write("MARKETPLACE_EXECUTOR_START_FAILED\n");
    process.exitCode = 1;
  });
}
module.exports = Object.freeze({ prepareExecutorConfiguration, start });
