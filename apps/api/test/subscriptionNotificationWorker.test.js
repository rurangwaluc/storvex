"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createSubscriptionNotificationWorker,
} = require("../src/modules/notifications/subscriptionNotificationWorker");

function fixture({
  workerEnabled = "true",
  preparationEnabled = "true",
  deliveryEnabled = "false",
  intervalMs = "60000",
  maxDeliveries = "3",
  run,
} = {}) {
  let calls = 0;

  const prisma = {};
  const env = {
    STORVEX_SUBSCRIPTION_EMAIL_WORKER_ENABLED: workerEnabled,
    STORVEX_SUBSCRIPTION_EMAIL_PREPARATION_ENABLED:
      preparationEnabled,
    STORVEX_SUBSCRIPTION_EMAIL_DELIVERY_ENABLED:
      deliveryEnabled,
    STORVEX_SUBSCRIPTION_EMAIL_WORKER_INTERVAL_MS: intervalMs,
    STORVEX_SUBSCRIPTION_EMAIL_WORKER_MAX_DELIVERIES:
      maxDeliveries,
  };

  const worker = createSubscriptionNotificationWorker({
    prisma,
    env,
    run: run || (async args => {
      calls++;
      assert.equal(args.prisma, prisma);
      assert.equal(args.env, env);
      assert.equal(args.maxDeliveries, 3);
      return { enabled: true, processed: 0, sent: 0 };
    }),
    log: { error() {} },
  });

  return {
    worker,
    env,
    prisma,
    calls: () => calls,
  };
}

test("worker is disabled by default", async () => {
  const worker = createSubscriptionNotificationWorker({
    prisma: {},
    env: {},
    run: async () => {
      throw new Error("MUST_NOT_RUN");
    },
  });

  assert.equal(worker.enabled(), false);
  assert.equal(worker.start(), null);
  assert.deepEqual(
    await worker.runOnce(),
    { skipped: true, reason: "DISABLED" }
  );
  await worker.stop();
});

test("preparation gate is required independently", async () => {
  const f = fixture({ preparationEnabled: "false" });

  assert.equal(f.worker.start(), null);
  assert.equal((await f.worker.runOnce()).skipped, true);
  assert.equal(f.calls(), 0);

  await f.worker.stop();
});

test("worker gate is required independently", async () => {
  const f = fixture({ workerEnabled: "false" });

  assert.equal(f.worker.start(), null);
  assert.equal((await f.worker.runOnce()).skipped, true);
  assert.equal(f.calls(), 0);

  await f.worker.stop();
});

test("manual execution passes bounded options", async () => {
  const f = fixture();

  const result = await f.worker.runOnce();

  assert.equal(result.enabled, true);
  assert.equal(f.calls(), 1);

  await f.worker.stop();
});

test("overlapping executions are skipped", async () => {
  let release;
  let calls = 0;

  const f = fixture({
    run: async () => {
      calls++;
      await new Promise(resolve => {
        release = resolve;
      });
      return { processed: 1 };
    },
  });

  const first = f.worker.runOnce();

  // Allow the injected runner to begin.
  await Promise.resolve();
  await Promise.resolve();

  const second = await f.worker.runOnce();

  assert.deepEqual(second, {
    skipped: true,
    reason: "ALREADY_RUNNING",
  });

  assert.equal(calls, 1);
  release();
  assert.equal((await first).processed, 1);

  await f.worker.stop();
});

test("shutdown waits for active execution", async () => {
  let release;
  let finished = false;

  const f = fixture({
    run: async () => {
      await new Promise(resolve => {
        release = resolve;
      });
    },
  });

  const running = f.worker.runOnce();

  await Promise.resolve();
  await Promise.resolve();

  const stopping = f.worker.stop().then(() => {
    finished = true;
  });

  await Promise.resolve();

  assert.equal(finished, false);
  assert.deepEqual(
    await f.worker.runOnce(),
    { skipped: true, reason: "STOPPING" }
  );

  release();
  await running;
  await stopping;

  assert.equal(finished, true);
});

test("invalid scheduling configuration is rejected", async () => {
  const f = fixture({ intervalMs: "1000" });

  await assert.rejects(
    f.worker.runOnce(),
    /Invalid subscription worker configuration/
  );

  assert.throws(
    () => f.worker.start(),
    /Invalid subscription worker configuration/
  );

  await f.worker.stop();
});

test("worker is never enabled by delivery flag alone", async () => {
  const f = fixture({
    workerEnabled: "false",
    preparationEnabled: "false",
    deliveryEnabled: "true",
  });

  assert.equal(f.worker.start(), null);
  assert.equal(f.calls(), 0);

  await f.worker.stop();
});

test("starting twice preserves one timer", async () => {
  const f = fixture();
  const first = f.worker.start();
  const second = f.worker.start();

  try {
    assert.ok(first);
    assert.equal(first, second);
  } finally {
    await f.worker.stop();
  }
});
