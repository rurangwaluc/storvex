"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");

const {
  superviseChild,
} = require("../src/isolated/commissionExecutorProcessLifecycle");

function harmlessChild(source, env = {}) {
  return spawn(process.execPath, ["-e", source], {
    env: {
      PATH: process.env.PATH || "/usr/bin:/bin",
      NODE_ENV: "test",
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
    shell: false,
    detached: false,
  });
}

function timeout(promise, milliseconds = 4000) {
  let timer;

  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new Error("CHILD_TEST_TIMEOUT")),
        milliseconds
      );
    }),
  ]).finally(() => clearTimeout(timer));
}

test("normal child exit is observed", async () => {
  const child = harmlessChild("process.exit(0)");
  const lifecycle = superviseChild(child);

  const result = await timeout(lifecycle.completed);

  assert.equal(result.status, "exited");
  assert.equal(result.code, 0);
});

test("unexpected child failure is observed", async () => {
  const child = harmlessChild("process.exit(17)");
  const lifecycle = superviseChild(child);

  const result = await timeout(lifecycle.completed);

  assert.equal(result.status, "exited");
  assert.equal(result.code, 17);
});

test("SIGTERM stops a cooperative child", async () => {
  const child = harmlessChild(
    "setInterval(() => {}, 1000)"
  );

  const lifecycle = superviseChild(child, {
    graceMs: 400,
    killMs: 1500,
  });

  const result = await timeout(lifecycle.stop());

  assert.equal(result.status, "exited");
  assert.equal(result.signal, "SIGTERM");
});

test("SIGKILL stops a child that ignores SIGTERM", async () => {
  const child = harmlessChild(`
    process.on("SIGTERM", () => {});
    process.stdout.write("READY\\n");
    setInterval(() => {}, 1000);
  `);

  const lifecycle = superviseChild(child, {
    graceMs: 200,
    killMs: 1500,
  });

  try {
    await timeout(new Promise((resolve, reject) => {
      child.stdout.once("data", chunk => {
        if (chunk.toString().includes("READY")) resolve();
        else reject(new Error("CHILD_NOT_READY"));
      });
      child.once("error", reject);
    }));

    const result = await timeout(lifecycle.stop());

    assert.equal(result.status, "exited");
    assert.equal(result.signal, "SIGKILL");
  } finally {
    child.kill("SIGKILL");
  }
});

test("repeated shutdown shares one completion result", async () => {
  const child = harmlessChild(
    "setInterval(() => {}, 1000)"
  );

  const lifecycle = superviseChild(child);

  const first = lifecycle.stop();
  const second = lifecycle.stop();

  assert.equal(first, second);

  const result = await timeout(first);
  assert.equal(result.status, "exited");
});

test("child does not inherit platform or payment secrets", async () => {
  const source = `
    const forbidden = [
      "PLATFORM_JWT_SECRET",
      "JWT_SECRET",
      "DATABASE_URL",
      "FLUTTERWAVE_SECRET_KEY"
    ];
    const found = forbidden.filter(
      key => process.env[key] !== undefined
    );
    process.stdout.write(JSON.stringify(found));
  `;

  const child = harmlessChild(source, {
    STORVEX_LIFECYCLE_TEST: "yes",
  });

  let output = "";

  child.stdout.on("data", chunk => {
    output += chunk.toString();
  });

  const lifecycle = superviseChild(child);

  const result = await timeout(lifecycle.completed);

  assert.equal(result.status, "exited");
  assert.equal(result.code, 0);
  assert.deepEqual(JSON.parse(output), []);
});

test("invalid lifecycle timeout settings fail closed", () => {
  const child = {
    once() {},
    kill() {},
  };

  assert.throws(
    () => superviseChild(child, { graceMs: 0 }),
    /MARKETPLACE_LIFECYCLE_DENIED/
  );

  assert.throws(
    () => superviseChild(child, { killMs: 60000 }),
    /MARKETPLACE_LIFECYCLE_DENIED/
  );
});
