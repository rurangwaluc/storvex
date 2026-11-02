"use strict";

const ID = /^[A-Za-z0-9_-]{1,100}$/;

function denied() {
  const error = new Error("BE11_AUTHORIZATION_DENIED");
  error.code = "BE11_AUTHORIZATION_DENIED";
  throw error;
}

function valid(value) {
  return typeof value === "string" && ID.test(value);
}

async function authorizeReporting({ user, prisma }) {
  if (
    !user ||
    !valid(user.id) ||
    !valid(user.tenantId) ||
    !valid(user.tokenId) ||
    !valid(user.sessionId) ||
    user.normalizedRole !== "OWNER" ||
    user.role !== "OWNER" ||
    user.isOwner !== true ||
    user.platform !== false
  ) {
    denied();
  }

  if (
    !prisma ||
    typeof prisma.user.findFirst !== "function" ||
    typeof prisma.userSession.findFirst !== "function" ||
    typeof prisma.tenant.findUnique !== "function"
  ) {
    denied();
  }

  // Revalidate against authoritative records, not JWT role claims.
  const [account, session, tenant] = await Promise.all([
    prisma.user.findFirst({
      where: {
        id: user.id,
        tenantId: user.tenantId,
      },
      select: {
        id: true,
        tenantId: true,
        role: true,
        isActive: true,
      },
    }),

    prisma.userSession.findFirst({
      where: {
        id: user.sessionId,
        userId: user.id,
        tenantId: user.tenantId,
        tokenId: user.tokenId,
      },
      select: {
        id: true,
        isRevoked: true,
        expiresAt: true,
      },
    }),

    prisma.tenant.findUnique({
      where: {
        id: user.tenantId,
      },
      select: {
        id: true,
        status: true,
      },
    }),
  ]);

  if (
    !account ||
    !session ||
    !tenant ||
    account.id !== user.id ||
    account.tenantId !== user.tenantId ||
    account.role !== "OWNER" ||
    account.isActive !== true ||
    session.id !== user.sessionId ||
    session.isRevoked !== false ||
    !(session.expiresAt instanceof Date) ||
    !Number.isFinite(session.expiresAt.getTime()) ||
    session.expiresAt.getTime() <= Date.now() ||
    tenant.id !== user.tenantId ||
    tenant.status !== "ACTIVE"
  ) {
    denied();
  }

  return Object.freeze({
    provenance: "server-verified",
    role: "TENANT_OWNER",
    tenantId: account.tenantId,
    actorReference: account.id,
  });
}

module.exports = { authorizeReporting };
