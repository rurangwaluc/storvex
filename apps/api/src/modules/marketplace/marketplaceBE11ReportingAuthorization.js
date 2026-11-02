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


/**
 * Execute reporting under a consistent authorization snapshot.
 *
 * The transaction takes shared row locks on the account, session
 * and tenant. Concurrent revocation/demotion must wait until the
 * read completes; changes committed first are rejected.
 *
 * This provides authorization consistency, not database permissions.
 * The caller still needs an independently restricted reporting adapter.
 */
async function withLockedReportingAuthorization({
  user,
  prisma,
  execute,
}) {
  if (typeof execute !== "function") denied();

  if (!prisma || typeof prisma.$transaction !== "function") {
    denied();
  }

  return prisma.$transaction(async (tx) => {
    if (typeof tx.$queryRaw !== "function") denied();

    // Initial validation also rejects incomplete or forged session context.
    const preliminary = await authorizeReporting({ user, prisma: tx });

    const locked = await tx.$queryRaw`
      SELECT
        u.id AS "userId",
        u."tenantId" AS "tenantId",
        u.role::text AS "role",
        u.is_active AS "active",
        s."isRevoked" AS "revoked",
        s."expiresAt" AS "expiresAt",
        t.status::text AS "tenantStatus"
      FROM "User" u
      JOIN "UserSession" s
        ON s."userId" = u.id
       AND s."tenantId" = u."tenantId"
      JOIN "Tenant" t
        ON t.id = u."tenantId"
      WHERE u.id = ${user.id}
        AND u."tenantId" = ${user.tenantId}
        AND s.id = ${user.sessionId}
        AND s."tokenId" = ${user.tokenId}
      FOR SHARE OF u, s, t
    `;

    if (!Array.isArray(locked) || locked.length !== 1) denied();

    const row = locked[0];

    if (
      row.userId !== user.id ||
      row.tenantId !== preliminary.tenantId ||
      row.role !== "OWNER" ||
      row.active !== true ||
      row.revoked !== false ||
      !(row.expiresAt instanceof Date) ||
      row.expiresAt.getTime() <= Date.now() ||
      row.tenantStatus !== "ACTIVE"
    ) {
      denied();
    }

    return execute({
      transaction: tx,
      trustedAuthorization: preliminary,
    });
  }, {
    isolationLevel: "ReadCommitted",
    maxWait: 5000,
    timeout: 10000,
  });
}

module.exports = {
  authorizeReporting,
  withLockedReportingAuthorization,
};
