"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  inspectCommissionApprovalAuthority,
} = require(
  "../src/modules/marketplace/marketplaceCommissionApprovalTransaction"
);

const actor = Object.freeze({
  platformUserId: "owner-1",
  role: "PLATFORM_OWNER",
  transactionRevalidationRequired: true,
  approvalAuthorized: false,
});

function fixture(record = {
  id: "owner-1",
  role: "PLATFORM_OWNER",
  isActive: true,
}) {
  const calls = [];

  return {
    calls,
    tx: {
      async $queryRaw(strings, ...params) {
        calls.push({ sql: strings.join("?"), params });
        return record === null ? [] : [record];
      },
    },
  };
}

async function denied(input) {
  await assert.rejects(
    inspectCommissionApprovalAuthority(input),
    error =>
      error?.code ===
      "MARKETPLACE_COMMISSION_APPROVAL_AUTHORITY_DENIED"
  );
}

test("missing transaction is denied", async () => {
  await denied({ actor });
});

test("missing or invalid actor is denied", async () => {
  const { tx } = fixture();

  for (const value of [
    null,
    {},
    { ...actor, platformUserId: null },
    { ...actor, platformUserId: "bad id" },
    { ...actor, platformUserId: 123 },
  ]) {
    await denied({ tx, actor: value });
  }
});

test("platform admin cannot request approval inspection", async () => {
  const { tx, calls } = fixture();

  await denied({
    tx,
    actor: { ...actor, role: "PLATFORM_ADMIN" },
  });

  assert.equal(calls.length, 0);
});

test("fake authorized actor is rejected", async () => {
  const { tx } = fixture();

  await denied({
    tx,
    actor: { ...actor, approvalAuthorized: true },
  });
});

test("missing authority context is denied", async () => {
  const { tx } = fixture();

  await denied({
    tx,
    actor: {
      platformUserId: "owner-1",
      role: "PLATFORM_OWNER",
    },
  });
});

test("active owner is checked with a row lock", async () => {
  const { tx, calls } = fixture();

  const result = await inspectCommissionApprovalAuthority({
    tx, actor,
  });

  assert.equal(calls.length, 1);
  assert.match(
    calls[0].sql,
    /FROM public\."platform_users" p/
  );
  assert.match(calls[0].sql, /FOR UPDATE OF p/);
  assert.deepEqual(calls[0].params, ["owner-1"]);

  assert.equal(result.activeStaffRecordLocked, true);
  assert.equal(result.commissionApprovalAuthorized, false);
  assert.equal(result.ledgerPostingAuthorized, false);
  assert.equal(result.reviewOnly, true);
  assert.ok(Object.isFrozen(result));
});

test("deactivated platform owner is denied", async () => {
  await denied({
    tx: fixture({
      id: "owner-1",
      role: "PLATFORM_OWNER",
      isActive: false,
    }).tx,
    actor,
  });
});

test("demoted platform owner is denied", async () => {
  await denied({
    tx: fixture({
      id: "owner-1",
      role: "PLATFORM_ADMIN",
      isActive: true,
    }).tx,
    actor,
  });
});

test("another owner's identity is denied", async () => {
  await denied({
    tx: fixture({
      id: "owner-2",
      role: "PLATFORM_OWNER",
      isActive: true,
    }).tx,
    actor,
  });
});

test("missing staff record is denied", async () => {
  await denied({
    tx: fixture(null).tx,
    actor,
  });
});

test("database failures cannot grant access", async () => {
  const tx = {
    async $queryRaw() {
      throw new Error("SIMULATED_DB_FAILURE");
    },
  };

  await denied({ tx, actor });
});

test("multiple identity records are denied", async () => {
  const tx = {
    async $queryRaw() {
      return [
        {
          id: "owner-1",
          role: "PLATFORM_OWNER",
          isActive: true,
        },
        {
          id: "owner-1",
          role: "PLATFORM_OWNER",
          isActive: true,
        },
      ];
    },
  };

  await denied({ tx, actor });
});
