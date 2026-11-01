"use strict";

const { spawn } = require("node:child_process");
const {
  superviseChild,
} = require("./commissionExecutorProcessLifecycle");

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

  const lifecycle = superviseChild(child);

  return Object.freeze({
    pid: child.pid ?? null,
    completed: lifecycle.completed,
    stop: lifecycle.stop,
  });
}

module.exports = Object.freeze({ launchExecutor });
