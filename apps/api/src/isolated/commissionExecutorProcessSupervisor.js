"use strict";

const { spawn } = require("node:child_process");

const {
  createExecutorLaunchEnvironment,
} = require("./commissionExecutorLaunchContract");

const { realpathSync } = require("node:fs");
const path = require("node:path");

const WORKER = realpathSync(
  path.join(__dirname, "commissionFinancialExecutorWorker.js")
);

function launchExecutor(input, options = {}) {
  if (
    !options ||
    Object.keys(options).some(key => key !== "onExit")
  ) {
    throw new Error("MARKETPLACE_LAUNCH_DENIED");
  }

  const env = createExecutorLaunchEnvironment(input);

  const child = spawn(process.execPath, [WORKER], {
    cwd: path.dirname(WORKER),
    env: {
      ...env,
      NODE_ENV: "test",
    },
    shell: false,
    detached: false,
    stdio: ["ignore", "ignore", "ignore"],
    windowsHide: true,
  });

  let settled = false;

  const completed = new Promise(resolve => {
    child.once("error", () => {
      settled = true;
      resolve({ status: "failed" });
    });

    child.once("exit", () => {
      if (settled) return;
      settled = true;
      resolve({ status: "exited" });
    });
  });

  return Object.freeze({
    pid: child.pid ?? null,
    completed,
    stop() {
      if (!settled && child.pid) {
        child.kill("SIGTERM");
      }
    },
  });
}

module.exports = Object.freeze({ launchExecutor });
