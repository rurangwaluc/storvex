"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const serverPath = path.join(
  __dirname,
  "../src/server.js"
);

const serverSource = fs.readFileSync(serverPath, "utf8");

function harness() {
  const events = [];
  const handlers = {};
  let listenCallback;
  let closeCallback;
  let resolveStop;

  const stopPromise = new Promise(resolve => {
    resolveStop = resolve;
  });

  const prisma = {
    async $disconnect() {
      events.push("prisma.disconnect");
    },
  };

  const server = {
    close(callback) {
      events.push("server.close");
      closeCallback = callback;
    },
  };

  const modules = {
    dotenv: {
      config() {
        events.push("dotenv.config");
      },
    },
    "./app": {
      locals: {},
      listen(port, host, callback) {
        assert.equal(host, "0.0.0.0");
        listenCallback = callback;
        events.push("server.listen");
        return server;
      },
    },
    "./config/database": prisma,
    "./lib/cache/redisClient": {
      async connectRedis() {
        events.push("redis.connect");
      },
      async disconnectRedis() {
        events.push("redis.disconnect");
      },
    },
    "./modules/whatsapp/whatsapp.broadcasts.worker": {
      startWhatsAppBroadcastWorker() {
        events.push("whatsapp.start");
      },
      stopWhatsAppBroadcastWorker() {
        events.push("whatsapp.stop");
      },
    },
    "./modules/notifications/subscriptionNotificationWorker": {
      createSubscriptionNotificationWorker({ prisma: supplied }) {
        assert.equal(supplied, prisma);
        events.push("subscription.create");
        return {
          start() {
            events.push("subscription.start");
          },
          stop() {
            events.push("subscription.stop");
            return stopPromise;
          },
        };
      },
    },
    "./modules/marketplace/marketplaceM3PrivateWebhookHost": {
      async bootstrapM3PrivateWebhookHost() { return null; },
    },
    "./modules/marketplace/marketplaceM3RecoveryLoop": {
      createM3RecoveryLoop() {
        throw new Error("M3 loop must not start without a private host");
      },
    },
    "./modules/marketplace/marketplaceM6LiveHostBootstrap": {
      async bootstrapM6LiveEvidenceHost() { return null; },
    },
    "./modules/marketplace/marketplaceM6BuyerReviewBootstrap": {
      async bootstrapM6BuyerReviewHost() { return null; },
    },
  };

  const fakeProcess = {
    env: { PORT: "5017" },
    once(signal, callback) {
      handlers[signal] = callback;
    },
    exit(code) {
      events.push(`process.exit:${code}`);
    },
  };

  vm.runInNewContext(serverSource, {
    require(name) {
      if (!Object.hasOwn(modules, name)) {
        throw new Error(`Unexpected dependency: ${name}`);
      }
      return modules[name];
    },
    process: fakeProcess,
    console: { log() {}, error() {} },
    Promise,
  }, {
    filename: "server.js",
    timeout: 2000,
  });

  return {
    events,
    handlers,
    startListening() {
      assert.equal(typeof listenCallback, "function");
      listenCallback();
    },
    completeServerClose() {
      assert.equal(typeof closeCallback, "function");
      closeCallback();
    },
    finishWorker() {
      resolveStop();
    },
  };
}

async function flush() {
  for (let i = 0; i < 8; i++) {
    await Promise.resolve();
  }
}

test("API startup connects both workers using shared Prisma", () => {
  const h = harness();

  h.startListening();

  assert.ok(h.events.includes("whatsapp.start"));
  assert.ok(h.events.includes("subscription.start"));
  assert.ok(h.events.includes("redis.connect"));

  assert.equal(
    h.events.filter(x => x === "subscription.create").length,
    1
  );
  assert.equal(
    h.events.filter(x => x === "subscription.start").length,
    1
  );

  assert.ok(
    h.events.indexOf("subscription.create") <
    h.events.indexOf("subscription.start")
  );
});

test("shutdown waits for subscription worker before Prisma disconnect", async () => {
  const h = harness();

  h.startListening();
  h.handlers.SIGTERM();

  assert.ok(h.events.includes("whatsapp.stop"));
  assert.ok(h.events.includes("subscription.stop"));
  assert.ok(h.events.includes("server.close"));

  h.completeServerClose();

  await flush();

  assert.equal(
    h.events.includes("prisma.disconnect"),
    false
  );
  assert.equal(
    h.events.includes("process.exit:0"),
    false
  );

  h.finishWorker();

  await flush();

  assert.ok(h.events.includes("prisma.disconnect"));
  assert.ok(h.events.includes("redis.disconnect"));
  assert.ok(h.events.includes("process.exit:0"));

  assert.ok(
    h.events.indexOf("subscription.stop") <
    h.events.indexOf("prisma.disconnect")
  );

  assert.ok(
    h.events.indexOf("prisma.disconnect") <
    h.events.indexOf("process.exit:0")
  );
});

test("repeated termination signals do not stop twice", async () => {
  const h = harness();

  h.startListening();
  h.handlers.SIGINT();
  h.handlers.SIGTERM();

  assert.equal(
    h.events.filter(x => x === "subscription.stop").length,
    1
  );
  assert.equal(
    h.events.filter(x => x === "whatsapp.stop").length,
    1
  );
  assert.equal(
    h.events.filter(x => x === "server.close").length,
    1
  );

  h.completeServerClose();
  h.finishWorker();

  await flush();

  assert.equal(
    h.events.filter(x => x === "prisma.disconnect").length,
    1
  );
  assert.equal(
    h.events.filter(x => x === "process.exit:0").length,
    1
  );
});
