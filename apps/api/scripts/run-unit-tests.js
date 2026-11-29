"use strict";

const { readdirSync } = require("node:fs");
const { resolve } = require("node:path");
const { spawnSync } = require("node:child_process");

const root = resolve(__dirname, "../../..");
const testDir = resolve(root, "apps/api/test");
// These suites require an independently provisioned acceptance database and
// dedicated login environment. Keep them out of the hermetic unit command;
// they are run by their own PostgreSQL acceptance harnesses.
const excluded = /(?:\.postgres\.test\.js$|RealPostgres\.test\.js$|PrismaTlsPostgres\.test\.js$|PostgresV2Integration\.test\.js$)/;
const files = readdirSync(testDir)
  .filter(name => name.endsWith(".test.js") && !excluded.test(name))
  .map(name => resolve(testDir, name));

const result = spawnSync(process.execPath, ["--test", ...files], {
  cwd: root,
  env: { ...process.env, NODE_ENV: "test" },
  stdio: "inherit"
});

if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
