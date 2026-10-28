"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  LEASE_KEY,
  LEASE_DURATION_MS,
  acquireSubscriptionNotificationLease,
  renewSubscriptionNotificationLease,
  releaseSubscriptionNotificationLease,
} = require(
  "../src/modules/notifications/subscriptionNotificationLease"
);

const NOW = new Date("2026-10-28T09:00:00.000Z");
const TOKEN_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TOKEN_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function fixture() {
  let row = null;

  const prisma = {
    subscriptionNotificationLease: {
      async create({ data }) {
        if (row) {
          const error = new Error("Duplicate");
          error.code = "P2002";
          throw error;
        }

        row = { ...data };
        return { ...row };
      },

      async updateMany({ where, data }) {
        if (!row || row.key !== where.key) {
          return { count: 0 };
        }

        if (
          where.ownerToken !== undefined &&
          row.ownerToken !== where.ownerToken
        ) {
          return { count: 0 };
        }

        if (where.OR) {
          const eligible = where.OR.some(condition =>
            condition.leaseUntil === null
              ? row.leaseUntil === null
              : row.leaseUntil !== null &&
                row.leaseUntil < condition.leaseUntil.lt
          );

          if (!eligible) return { count: 0 };
        }

        if (where.leaseUntil?.gt) {
          if (
            row.leaseUntil === null ||
            row.leaseUntil <= where.leaseUntil.gt
          ) {
            return { count: 0 };
          }
        }

        row = { ...row, ...data };
        return { count: 1 };
      },
    },
  };

  return {
    prisma,
    row: () => row && { ...row },
  };
}

test("first worker acquires singleton lease", async () => {
  const f = fixture();

  const result = await acquireSubscriptionNotificationLease({
    prisma: f.prisma,
    now: NOW,
    token: TOKEN_A,
  });

  assert.equal(result.acquired, true);
  assert.equal(f.row().key, LEASE_KEY);
  assert.equal(f.row().ownerToken, TOKEN_A);
  assert.equal(
    f.row().leaseUntil.getTime(),
    NOW.getTime() + LEASE_DURATION_MS
  );
});

test("competing worker cannot acquire active lease", async () => {
  const f = fixture();

  await acquireSubscriptionNotificationLease({
    prisma: f.prisma, now: NOW, token: TOKEN_A,
  });

  const second = await acquireSubscriptionNotificationLease({
    prisma: f.prisma, now: NOW, token: TOKEN_B,
  });

  assert.equal(second.acquired, false);
  assert.equal(second.token, null);
  assert.equal(f.row().ownerToken, TOKEN_A);
});

test("expired lease can be recovered", async () => {
  const f = fixture();

  await acquireSubscriptionNotificationLease({
    prisma: f.prisma, now: NOW, token: TOKEN_A,
  });

  const later = new Date(
    NOW.getTime() + LEASE_DURATION_MS + 1
  );

  const second = await acquireSubscriptionNotificationLease({
    prisma: f.prisma, now: later, token: TOKEN_B,
  });

  assert.equal(second.acquired, true);
  assert.equal(f.row().ownerToken, TOKEN_B);
});

test("active owner can renew lease", async () => {
  const f = fixture();

  await acquireSubscriptionNotificationLease({
    prisma: f.prisma, now: NOW, token: TOKEN_A,
  });

  const later = new Date(NOW.getTime() + 60000);

  assert.equal(
    await renewSubscriptionNotificationLease({
      prisma: f.prisma, now: later, token: TOKEN_A,
    }),
    true
  );

  assert.equal(
    f.row().leaseUntil.getTime(),
    later.getTime() + LEASE_DURATION_MS
  );
});

test("former owner cannot renew another worker's lease", async () => {
  const f = fixture();

  await acquireSubscriptionNotificationLease({
    prisma: f.prisma, now: NOW, token: TOKEN_A,
  });

  const later = new Date(
    NOW.getTime() + LEASE_DURATION_MS + 1
  );

  await acquireSubscriptionNotificationLease({
    prisma: f.prisma, now: later, token: TOKEN_B,
  });

  assert.equal(
    await renewSubscriptionNotificationLease({
      prisma: f.prisma, now: later, token: TOKEN_A,
    }),
    false
  );

  assert.equal(f.row().ownerToken, TOKEN_B);
});

test("expired owner cannot renew without reacquiring", async () => {
  const f = fixture();

  await acquireSubscriptionNotificationLease({
    prisma: f.prisma, now: NOW, token: TOKEN_A,
  });

  const later = new Date(
    NOW.getTime() + LEASE_DURATION_MS + 1
  );

  assert.equal(
    await renewSubscriptionNotificationLease({
      prisma: f.prisma, now: later, token: TOKEN_A,
    }),
    false
  );
});

test("former owner cannot release new owner's lease", async () => {
  const f = fixture();

  await acquireSubscriptionNotificationLease({
    prisma: f.prisma, now: NOW, token: TOKEN_A,
  });

  const later = new Date(
    NOW.getTime() + LEASE_DURATION_MS + 1
  );

  await acquireSubscriptionNotificationLease({
    prisma: f.prisma, now: later, token: TOKEN_B,
  });

  assert.equal(
    await releaseSubscriptionNotificationLease({
      prisma: f.prisma, token: TOKEN_A,
    }),
    false
  );

  assert.equal(f.row().ownerToken, TOKEN_B);
});

test("current owner can release lease", async () => {
  const f = fixture();

  await acquireSubscriptionNotificationLease({
    prisma: f.prisma, now: NOW, token: TOKEN_A,
  });

  assert.equal(
    await releaseSubscriptionNotificationLease({
      prisma: f.prisma, token: TOKEN_A,
    }),
    true
  );

  assert.equal(f.row().ownerToken, null);
  assert.equal(f.row().leaseUntil, null);
});

test("released lease is immediately available", async () => {
  const f = fixture();

  await acquireSubscriptionNotificationLease({
    prisma: f.prisma, now: NOW, token: TOKEN_A,
  });

  await releaseSubscriptionNotificationLease({
    prisma: f.prisma, token: TOKEN_A,
  });

  const second = await acquireSubscriptionNotificationLease({
    prisma: f.prisma, now: NOW, token: TOKEN_B,
  });

  assert.equal(second.acquired, true);
  assert.equal(f.row().ownerToken, TOKEN_B);
});

test("missing dependencies and invalid token fail closed", async () => {
  await assert.rejects(
    acquireSubscriptionNotificationLease({
      prisma: {},
      now: NOW,
      token: TOKEN_A,
    }),
    /Invalid notification lease dependencies/
  );

  await assert.rejects(
    acquireSubscriptionNotificationLease({
      prisma: fixture().prisma,
      now: NOW,
      token: "invalid",
    }),
    /Invalid notification lease token/
  );

  await assert.rejects(
    releaseSubscriptionNotificationLease({
      prisma: fixture().prisma,
      token: "invalid",
    }),
    /Invalid notification lease token/
  );
});
