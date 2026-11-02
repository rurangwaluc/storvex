"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  authorizeReporting,
} = require("../src/modules/marketplace/marketplaceBE11ReportingAuthorization");

const baseUser = Object.freeze({
  id: "owner_A",
  tenantId: "tenant_A",
  tokenId: "token_A",
  sessionId: "session_A",
  role: "OWNER",
  normalizedRole: "OWNER",
  isOwner: true,
  platform: false,
});

function fixture(overrides = {}) {
  const account = {
    id: "owner_A",
    tenantId: "tenant_A",
    role: "OWNER",
    isActive: true,
    ...overrides.account,
  };

  const session = {
    id: "session_A",
    isRevoked: false,
    expiresAt: new Date(Date.now() + 600000),
    ...overrides.session,
  };

  const tenant = {
    id: "tenant_A",
    status: "ACTIVE",
    ...overrides.tenant,
  };

  const calls = [];

  const prisma = {
    user: {
      async findFirst(args) {
        calls.push(["user", args]);
        return account;
      },
    },
    userSession: {
      async findFirst(args) {
        calls.push(["session", args]);
        return session;
      },
    },
    tenant: {
      async findUnique(args) {
        calls.push(["tenant", args]);
        return tenant;
      },
    },
  };

  return { prisma, calls };
}

test("valid active Owner session is revalidated", async () => {
  const { prisma, calls } = fixture();

  const authorization = await authorizeReporting({
    user: baseUser,
    prisma,
  });

  assert.deepEqual(authorization, {
    provenance: "server-verified",
    role: "TENANT_OWNER",
    tenantId: "tenant_A",
    actorReference: "owner_A",
  });

  assert.equal(calls.length, 3);
  assert.deepEqual(calls[1][1].where, {
    id: "session_A",
    userId: "owner_A",
    tenantId: "tenant_A",
    tokenId: "token_A",
  });
});

test("manager and platform identities denied", async () => {
  for (const user of [
    { ...baseUser, role: "MANAGER" },
    { ...baseUser, normalizedRole: "MANAGER" },
    { ...baseUser, platform: true },
    { ...baseUser, isOwner: false },
  ]) {
    await assert.rejects(
      authorizeReporting({ user, prisma: fixture().prisma }),
      /BE11_AUTHORIZATION_DENIED/
    );
  }
});

test("missing verified session identity denied", async () => {
  for (const key of ["tokenId", "sessionId", "tenantId", "id"]) {
    await assert.rejects(
      authorizeReporting({
        user: { ...baseUser, [key]: null },
        prisma: fixture().prisma,
      }),
      /BE11_AUTHORIZATION_DENIED/
    );
  }
});

test("revoked and expired sessions denied", async () => {
  for (const session of [
    { isRevoked: true },
    { expiresAt: new Date(Date.now() - 60000) },
    { expiresAt: null },
    { id: "different_session" },
  ]) {
    await assert.rejects(
      authorizeReporting({
        user: baseUser,
        prisma: fixture({ session }).prisma,
      }),
      /BE11_AUTHORIZATION_DENIED/
    );
  }
});

test("inactive accounts and changed roles denied", async () => {
  for (const account of [
    { isActive: false },
    { role: "MANAGER" },
    { tenantId: "tenant_B" },
    { id: "different_owner" },
  ]) {
    await assert.rejects(
      authorizeReporting({
        user: baseUser,
        prisma: fixture({ account }).prisma,
      }),
      /BE11_AUTHORIZATION_DENIED/
    );
  }
});

test("inactive or mismatched tenants denied", async () => {
  for (const tenant of [
    { status: "SUSPENDED" },
    { id: "tenant_B" },
  ]) {
    await assert.rejects(
      authorizeReporting({
        user: baseUser,
        prisma: fixture({ tenant }).prisma,
      }),
      /BE11_AUTHORIZATION_DENIED/
    );
  }
});

test("database failure denies authorization", async () => {
  const { prisma } = fixture();

  prisma.user.findFirst = async () => {
    throw new Error("DATABASE_UNAVAILABLE");
  };

  await assert.rejects(
    authorizeReporting({ user: baseUser, prisma }),
    /DATABASE_UNAVAILABLE/
  );
});
