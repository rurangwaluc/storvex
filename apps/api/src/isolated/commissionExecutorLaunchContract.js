"use strict";

const {
  prepareExecutorConfiguration,
} = require("./commissionFinancialExecutorWorker");

const REQUIRED = Object.freeze([
  "MARKETPLACE_FINANCIAL_DATABASE_URL",
  "STORVEX_APPLICATION_DB_IDENTITY",
  "STORVEX_EXECUTOR_SOCKET",
  "STORVEX_EXECUTOR_NONCE_DIR",
  "STORVEX_EXECUTOR_SERVICE_KEY",
]);

const OPTIONAL = Object.freeze([
  "STORVEX_EXECUTOR_PREVIOUS_SERVICE_KEY",
  "PGSSLROOTCERT",
]);

const ALLOWED = new Set([...REQUIRED, ...OPTIONAL]);

function createExecutorLaunchEnvironment(input) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.getPrototypeOf(input) !== Object.prototype
  ) {
    throw new Error("MARKETPLACE_LAUNCH_CONFIG_DENIED");
  }

  const keys = Reflect.ownKeys(input);

  for (const key of keys) {
    if (typeof key !== "string" || !ALLOWED.has(key)) {
      throw new Error("MARKETPLACE_LAUNCH_CONFIG_DENIED");
    }
  }

  const environment = Object.create(null);

  for (const key of REQUIRED) {
    if (typeof input[key] !== "string" ||
        !input[key].trim()) {
      throw new Error("MARKETPLACE_LAUNCH_CONFIG_DENIED");
    }
    environment[key] = input[key];
  }

  for (const key of OPTIONAL) {
    if (input[key] !== undefined) {
      environment[key] = input[key];
    }
  }

  if (environment.PGSSLROOTCERT !== undefined) {
    const fs = require("node:fs");
    const path = require("node:path");
    const certificate = environment.PGSSLROOTCERT;

    if (
      typeof certificate !== "string" ||
      !path.isAbsolute(certificate)
    ) {
      throw new Error("MARKETPLACE_LAUNCH_CONFIG_DENIED");
    }

    let stats;
    try {
      stats = fs.lstatSync(certificate);
    } catch {
      throw new Error("MARKETPLACE_LAUNCH_CONFIG_DENIED");
    }

    if (
      !stats.isFile() ||
      stats.isSymbolicLink() ||
      stats.size < 1 ||
      stats.size > 1024 * 1024 ||
      (stats.mode & 0o022) !== 0
    ) {
      throw new Error("MARKETPLACE_LAUNCH_CONFIG_DENIED");
    }
  }

  // Production execution is intentionally unavailable.
  environment.STORVEX_EXECUTOR_ENABLED = "local-test-only";

  // Reuse the existing worker's strict authorization,
  // key validation, and filesystem-permission checks.
  prepareExecutorConfiguration(environment);

  // No ...process.env, dotenv, or API credential inheritance.
  return Object.freeze(environment);
}

module.exports = Object.freeze({
  createExecutorLaunchEnvironment,
});
