"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  withLockedReportingAuthorization,
} = require("../src/modules/marketplace/marketplaceBE11ReportingAuthorization");

const user = Object.freeze({
  id: "owner_a",
  tenantId: "tenant_a",
  tokenId: "token_a",
  sessionId: "session_a",
  role: "OWNER",
  normalizedRole: "OWNER",
  isOwner: true,
  platform: false,
});

function fixture(overrides = {}) {
  const account = {
    id: user.id,
    tenantId: user.tenantId,
    role: "OWNER",
    isActive: true,
  };

  const session = {
    id: user.sessionId,
    isRevoked: false,
    expiresAt: new Date(Date.now() + 60000),
  };

  const tenant = {
    id: user.tenantId,
    status: "ACTIVE",
  };

  const row = {
    userId: user.id,
    tenantId: user.tenantId,
    role: "OWNER",
    active: true,
    revoked: false,
    expiresAt: session.expiresAt,
    tenantStatus: "ACTIVE",
    ...overrides,
  };

  const tx = {
    user: {
      findFirst: async () => account,
    },
    userSession: {
      findFirst: async () => session,
    },
    tenant: {
      findUnique: async () => tenant,
    },
    $queryRaw: async () => [row],
  };

  const prisma = {
    $transaction: async (callback) => callback(tx),
  };

  return { prisma, tx };
}

test("valid owner executes inside transaction", async () => {
  const { prisma, tx } = fixture();

  let executed = false;

  const result = await withLockedReportingAuthorization({
    user,
    prisma,
    execute: async ({ transaction, trustedAuthorization }) => {
      executed = true;
      assert.equal(transaction, tx);
      assert.equal(trustedAuthorization.tenantId, "tenant_a");
      return "AUTHORIZED";
    },
  });

  assert.equal(result, "AUTHORIZED");
  assert.equal(executed, true);
});

for (const [name, changes] of [
  ["revoked session", { revoked: true }],
  ["demoted owner", { role: "MANAGER" }],
  ["inactive account", { active: false }],
  ["inactive tenant", { tenantStatus: "SUSPENDED" }],
  ["cross tenant", { tenantId: "tenant_b" }],
  ["expired session", { expiresAt: new Date(0) }],
]) {
  test(`denies ${name} before executing report`, async () => {
    const { prisma } = fixture(changes);

    let executed = false;

    await assert.rejects(
      withLockedReportingAuthorization({
        user,
        prisma,
        execute: async () => {
          executed = true;
        },
      }),
      /BE11_AUTHORIZATION_DENIED/
    );

    assert.equal(executed, false);
  });
}

test("database failure denies report", async () => {
  const { prisma, tx } = fixture();

  tx.$queryRaw = async () => {
    throw new Error("DATABASE_UNAVAILABLE");
  };

  await assert.rejects(
    withLockedReportingAuthorization({
      user,
      prisma,
      execute: async () => "SHOULD_NOT_RUN",
    }),
    /DATABASE_UNAVAILABLE/
  );
});

test("missing transaction capability denies report", async () => {
  await assert.rejects(
    withLockedReportingAuthorization({
      user,
      prisma: {},
      execute: async () => "SHOULD_NOT_RUN",
    }),
    /BE11_AUTHORIZATION_DENIED/
  );
});
