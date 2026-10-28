"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");

const schema = fs.readFileSync(
  path.join(root, "prisma/schema.prisma"), "utf8"
);

const migration = fs.readFileSync(
  path.join(
    root,
    "prisma/migrations",
    "20261028100000_subscription_email_outbox",
    "migration.sql"
  ),
  "utf8"
);

test("email delivery uses a separate durable outbox", () => {
  assert.match(schema, /model SubscriptionEmailDelivery \{/);
  assert.match(schema, /eventKey\s+String\s+@unique/);
  assert.match(schema, /recipientEmail\s+String/);
  assert.match(schema, /payload\s+Json/);
  assert.match(schema, /attempts\s+Int/);
  assert.match(schema, /leaseUntil\s+DateTime\?/);
  assert.match(schema, /providerMessageId\s+String\?/);
  assert.match(schema, /sentAt\s+DateTime\?/);
});

test("database migration enforces unique notification events", () => {
  assert.match(
    migration,
    /CREATE UNIQUE INDEX "SubscriptionEmailDelivery_eventKey_key"/
  );
  assert.match(
    migration,
    /FOREIGN KEY \("tenantId"\) REFERENCES "Tenant"\("id"\)/
  );
});

test("delivery outbox supports retries and worker leases", () => {
  assert.match(schema, /nextAttemptAt\s+DateTime/);
  assert.match(schema, /status\s+String/);
  assert.match(migration, /"leaseUntil" TIMESTAMP\(3\)/);
  assert.match(migration, /"lastError" TEXT/);
});

test("in-app notifications remain separate", () => {
  assert.match(schema, /model Notification \{/);
  assert.match(
    schema,
    /subscriptionEmailDeliveries\s+SubscriptionEmailDelivery\[\]/
  );
});
