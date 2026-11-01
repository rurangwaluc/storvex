"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  launchExecutor,
} = require("../src/isolated/commissionExecutorProcessSupervisor");

test("rejects absent executor configuration", () => {
  assert.throws(() => launchExecutor({}));
});

test("rejects arbitrary process-launch options", () => {
  assert.throws(
    () => launchExecutor({}, {
      command: "/bin/sh",
    }),
    /MARKETPLACE_LAUNCH_DENIED/
  );
});

test("rejects inherited platform authentication credentials", () => {
  assert.throws(
    () => launchExecutor({
      PLATFORM_JWT_SECRET: "forbidden",
    })
  );
});

test("rejects attempts to activate production executor", () => {
  assert.throws(
    () => launchExecutor({
      STORVEX_EXECUTOR_ENABLED: "production",
    })
  );
});

test("does not permit caller-selected executable or shell", () => {
  assert.throws(
    () => launchExecutor({}, {
      executable: "/bin/sh",
      shell: true,
    }),
    /MARKETPLACE_LAUNCH_DENIED/
  );
});
