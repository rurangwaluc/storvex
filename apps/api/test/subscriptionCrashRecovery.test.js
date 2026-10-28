"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  claimOneEmail,
  recoverExpiredSendingEmails,
} = require("../src/modules/notifications/subscriptionEmailOutbox");

const now = new Date("2026-10-28T12:00:00Z");
const expired = new Date("2026-10-28T11:58:00Z");
const future = new Date("2026-10-28T12:02:00Z");

function fakeDatabase(job, { loseRace = false } = {}) {
  const state = { ...job };
  const updates = [];

  const prisma = {
    subscriptionEmailDelivery: {
      async findMany({ where }) {
        if (where.status === "SENDING") {
          return (
            state.status === "SENDING" &&
            state.leaseUntil < where.leaseUntil.lt
          ) ? [{ ...state }] : [];
        }

        // An expired SENDING job must not be returned by
        // the normal claim query.
        const eligible = where.OR.some(condition =>
          condition.status === state.status &&
          (
            condition.nextAttemptAt?.lte >= state.nextAttemptAt ||
            condition.leaseUntil?.lt > state.leaseUntil
          )
        );

        return eligible ? [{ ...state }] : [];
      },
      async updateMany(args) {
        updates.push(args);

        if (loseRace) return { count: 0 };

        if (
          args.where.status !== state.status ||
          args.where.attempts !== state.attempts
        ) return { count: 0 };

        if (
          args.where.leaseUntil &&
          args.where.leaseUntil.getTime() !==
            state.leaseUntil?.getTime()
        ) return { count: 0 };

        state.status = args.data.status;

        if ("leaseUntil" in args.data) {
          state.leaseUntil = args.data.leaseUntil;
        }

        return { count: 1 };
      },
    },
  };

  return { prisma, state, updates };
}

function job(leaseUntil = expired) {
  return {
    id: "test-job",
    status: "SENDING",
    attempts: 1,
    leaseUntil,
    updatedAt: expired,
    nextAttemptAt: expired,
  };
}

test("expired SENDING cannot be automatically reclaimed", async () => {
  const f = fakeDatabase(job());

  assert.equal(
    await claimOneEmail({ prisma: f.prisma, now }),
    null
  );

  assert.equal(f.updates.length, 0);
});

test("crashed worker job becomes UNCERTAIN", async () => {
  const f = fakeDatabase(job());

  const result = await recoverExpiredSendingEmails({
    prisma: f.prisma,
    now,
  });

  assert.equal(result.recovered, 1);
  assert.equal(f.state.status, "UNCERTAIN");
  assert.equal(f.state.leaseUntil, null);
  assert.match(
    f.state.status,
    /UNCERTAIN/
  );
});

test("active worker lease remains untouched", async () => {
  const f = fakeDatabase(job(future));

  const result = await recoverExpiredSendingEmails({
    prisma: f.prisma,
    now,
  });

  assert.equal(result.recovered, 0);
  assert.equal(f.state.status, "SENDING");
  assert.equal(f.updates.length, 0);
});

test("recovery cannot overwrite a racing update", async () => {
  const f = fakeDatabase(job(), { loseRace: true });

  const result = await recoverExpiredSendingEmails({
    prisma: f.prisma,
    now,
  });

  assert.equal(result.recovered, 0);
  assert.equal(f.state.status, "SENDING");
});

test("recovery never accepts an unsafe limit", async () => {
  const f = fakeDatabase(job());

  await assert.rejects(
    recoverExpiredSendingEmails({
      prisma: f.prisma,
      now,
      limit: 0,
    }),
    /Invalid email recovery configuration/
  );
});
