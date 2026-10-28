"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { PrismaClient } = require("@prisma/client");

const {
  LEASE_KEY,
  LEASE_DURATION_MS,
  acquireSubscriptionNotificationLease,
  renewSubscriptionNotificationLease,
  releaseSubscriptionNotificationLease,
} = require(
  "../../src/modules/notifications/subscriptionNotificationLease"
);

test(
  "independent PostgreSQL clients coordinate one notification lease",
  { timeout: 60000 },
  async () => {
    const url = new URL(process.env.DATABASE_URL || "");

    assert.ok(
      ["postgres:", "postgresql:"].includes(url.protocol)
    );
    assert.ok(
      ["localhost", "127.0.0.1"].includes(url.hostname)
    );
    assert.equal(url.port, "5432");
    assert.equal(url.pathname, "/storvex_payment_test");
    assert.equal(process.env.NODE_ENV, "test");
    assert.equal(process.env.FLUTTERWAVE_LIVE_ENABLED, "false");
    assert.equal(
      process.env.STORVEX_SUBSCRIPTION_EMAIL_DELIVERY_ENABLED,
      "false"
    );

    const clients = Array.from(
      { length: 5 },
      () => new PrismaClient()
    );

    const db = clients[0];
    const tokens = [
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    ];

    try {
      const identity = await db.$queryRaw`
        SELECT current_database() AS name
      `;

      assert.equal(
        identity[0]?.name,
        "storvex_payment_test"
      );

      const existing =
        await db.subscriptionNotificationLease.findUnique({
          where: { key: LEASE_KEY },
        });

      assert.equal(
        existing,
        null,
        "STOP: Test lease already exists; do not overwrite."
      );

      console.log("PASS: Isolated database and empty lease verified.");

      const clock = await db.$queryRaw`
        SELECT CURRENT_TIMESTAMP AS now
      `;

      const now = clock[0].now;

      const results = await Promise.all(
        clients.map((prisma, index) =>
          acquireSubscriptionNotificationLease({
            prisma,
            now,
            token: tokens[index],
          })
        )
      );

      const winners = results
        .map((result, index) => ({ result, index }))
        .filter(item => item.result.acquired);

      assert.equal(winners.length, 1);

      const winnerToken = tokens[winners[0].index];
      const loserIndex = results.findIndex(
        result => !result.acquired
      );
      const loserToken = tokens[loserIndex];
      const loserClient = clients[loserIndex];

      console.log("PASS: Five independent clients yield one owner.");

      const activeAttempt =
        await acquireSubscriptionNotificationLease({
          prisma: loserClient,
          now: new Date(now.getTime() + 1000),
          token: loserToken,
        });

      assert.equal(activeAttempt.acquired, false);

      console.log("PASS: Active lease blocks competing clients.");

      assert.equal(
        await renewSubscriptionNotificationLease({
          prisma: clients[winners[0].index],
          token: winnerToken,
          now: new Date(now.getTime() + 60000),
        }),
        true
      );

      console.log("PASS: Current owner renews its lease.");

      const expiredAt = new Date(
        now.getTime() + LEASE_DURATION_MS + 60001
      );

      const recovered =
        await acquireSubscriptionNotificationLease({
          prisma: loserClient,
          now: expiredAt,
          token: loserToken,
        });

      assert.equal(recovered.acquired, true);

      console.log("PASS: Expired lease transfers to another client.");

      assert.equal(
        await renewSubscriptionNotificationLease({
          prisma: clients[winners[0].index],
          token: winnerToken,
          now: expiredAt,
        }),
        false
      );

      assert.equal(
        await releaseSubscriptionNotificationLease({
          prisma: clients[winners[0].index],
          token: winnerToken,
        }),
        false
      );

      const owned =
        await db.subscriptionNotificationLease.findUnique({
          where: { key: LEASE_KEY },
        });

      assert.equal(owned.ownerToken, loserToken);

      console.log("PASS: Former owner cannot renew or release.");

      assert.equal(
        await releaseSubscriptionNotificationLease({
          prisma: loserClient,
          token: loserToken,
        }),
        true
      );

      const again =
        await acquireSubscriptionNotificationLease({
          prisma: clients[winners[0].index],
          now: expiredAt,
          token: winnerToken,
        });

      assert.equal(again.acquired, true);

      console.log("PASS: Released lease immediately reusable.");
    } finally {
      // All writes and cleanup target the verified isolated DB.
      // Never delete anything if database identity is unexpected.
      try {
        const identity = await db.$queryRaw`
          SELECT current_database() AS name
        `;

        if (identity[0]?.name === "storvex_payment_test") {
          const row =
            await db.subscriptionNotificationLease.findUnique({
              where: { key: LEASE_KEY },
            });

          if (row && tokens.includes(row.ownerToken)) {
            await db.subscriptionNotificationLease.deleteMany({
              where: {
                key: LEASE_KEY,
                ownerToken: { in: tokens },
              },
            });

            console.log("PASS: Test lease fixture cleaned.");
          }
        }
      } finally {
        await Promise.allSettled(
          clients.map(client => client.$disconnect())
        );
      }
    }
  }
);
