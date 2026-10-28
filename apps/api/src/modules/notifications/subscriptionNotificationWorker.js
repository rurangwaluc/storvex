"use strict";

const {
  runSubscriptionNotifications,
} = require("./subscriptionNotificationRunner");

const DEFAULT_INTERVAL_MS = 60000;
const MIN_INTERVAL_MS = 30000;
const MAX_INTERVAL_MS = 3600000;
const DEFAULT_MAX_DELIVERIES = 20;

function createSubscriptionNotificationWorker({
  prisma,
  env = process.env,
  run = runSubscriptionNotifications,
  log = console,
} = {}) {
  if (typeof run !== "function") {
    throw new Error("Subscription worker runner required");
  }

  let intervalHandle = null;
  let activeRun = null;
  let stopping = false;

  function enabled() {
    return (
      env?.STORVEX_SUBSCRIPTION_EMAIL_WORKER_ENABLED === "true" &&
      env?.STORVEX_SUBSCRIPTION_EMAIL_PREPARATION_ENABLED === "true"
    );
  }

  function configuration() {
    const intervalMs = Number(
      env.STORVEX_SUBSCRIPTION_EMAIL_WORKER_INTERVAL_MS ??
      DEFAULT_INTERVAL_MS
    );

    const maxDeliveries = Number(
      env.STORVEX_SUBSCRIPTION_EMAIL_WORKER_MAX_DELIVERIES ??
      DEFAULT_MAX_DELIVERIES
    );

    if (
      !Number.isSafeInteger(intervalMs) ||
      intervalMs < MIN_INTERVAL_MS ||
      intervalMs > MAX_INTERVAL_MS ||
      !Number.isSafeInteger(maxDeliveries) ||
      maxDeliveries < 1 ||
      maxDeliveries > 100
    ) {
      throw new Error("Invalid subscription worker configuration");
    }

    return { intervalMs, maxDeliveries };
  }

  async function runOnce() {
    if (stopping) {
      return { skipped: true, reason: "STOPPING" };
    }

    if (!enabled()) {
      return { skipped: true, reason: "DISABLED" };
    }

    if (activeRun) {
      return { skipped: true, reason: "ALREADY_RUNNING" };
    }

    const { maxDeliveries } = configuration();

    if (!prisma) {
      throw new Error("Subscription worker database required");
    }

    const task = Promise.resolve().then(() =>
      run({
        prisma,
        env,
        now: new Date(),
        maxDeliveries,
      })
    );

    activeRun = task;

    try {
      return await task;
    } finally {
      if (activeRun === task) activeRun = null;
    }
  }

  function start() {
    if (stopping || intervalHandle) {
      return intervalHandle;
    }

    // Check the explicit enablement gates before even
    // creating a timer or initiating database operations.
    if (!enabled()) {
      return null;
    }

    const { intervalMs } = configuration();

    if (!prisma) {
      throw new Error("Subscription worker database required");
    }

    intervalHandle = setInterval(() => {
      void runOnce().catch(() => {
        log.error("Subscription notification worker tick failed");
      });
    }, intervalMs);

    if (typeof intervalHandle.unref === "function") {
      intervalHandle.unref();
    }

    // Perform one bounded execution at startup.
    void runOnce().catch(() => {
      log.error("Subscription notification worker startup failed");
    });

    return intervalHandle;
  }

  async function stop() {
    stopping = true;

    if (intervalHandle) {
      clearInterval(intervalHandle);
      intervalHandle = null;
    }

    // Do not disconnect the shared Prisma connection while
    // an execution is still using it.
    if (activeRun) {
      await activeRun.catch(() => undefined);
    }
  }

  return {
    enabled,
    runOnce,
    start,
    stop,
  };
}

module.exports = {
  createSubscriptionNotificationWorker,
};
