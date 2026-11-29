"use strict";
const prisma = require("../../config/database");

const idPattern = /^[a-zA-Z0-9_-]{1,128}$/;
function denial(code = "FEEDBACK_MODERATION_FORBIDDEN", status = 403) {
  const error = new Error(code);
  error.code = code;
  error.status = status;
  return error;
}

function checkActor(actor) {
  if (!actor || !idPattern.test(String(actor.id || "")) ||
      !idPattern.test(String(actor.tenantId || "")) ||
      !idPattern.test(String(actor.sessionId || "")) ||
      actor.platform === true || actor.isOwner !== true ||
      actor.normalizedRole !== "OWNER") {
    throw denial();
  }
  return {
    id: actor.id,
    tenantId: actor.tenantId,
    sessionId: actor.sessionId,
  };
}

function checkQuery(query) {
  if (query && Object.keys(query).some(key => !["kind", "page"].includes(key))) {
    throw denial("FEEDBACK_QUERY_INVALID", 400);
  }
  const kind = query?.kind || "reviews";
  if (kind !== "reviews" && kind !== "comments") {
    throw denial("FEEDBACK_KIND_INVALID", 400);
  }
  const page = query?.page === undefined ? 1 : Number(query.page);
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000 ||
    (query?.page !== undefined && !/^[1-9]\d*$/.test(String(query.page)))) {
    throw denial("FEEDBACK_PAGE_INVALID", 400);
  }
  return { kind, page };
}

async function withAuthorizedOwner(db, actor, operation) {
  const a = checkActor(actor);
  return db.$transaction(async tx => {
    // Row locks keep owner role, session and tenant state stable
    // until the moderation decision commits or rolls back.
    const users = await tx.$queryRaw`
      SELECT id FROM "User"
      WHERE id = ${a.id} AND "tenantId" = ${a.tenantId}
      FOR UPDATE
    `;
    if (users.length !== 1) throw denial();

    const sessions = await tx.$queryRaw`
      SELECT id FROM "UserSession"
      WHERE id = ${a.sessionId} AND "userId" = ${a.id}
        AND "tenantId" = ${a.tenantId}
      FOR UPDATE
    `;
    if (sessions.length !== 1) throw denial();

    const tenants = await tx.$queryRaw`
      SELECT id FROM "Tenant" WHERE id = ${a.tenantId} FOR UPDATE
    `;
    if (tenants.length !== 1) throw denial();

    const [user, session, tenant] = await Promise.all([
      tx.user.findFirst({
        where: { id: a.id, tenantId: a.tenantId, role: "OWNER", isActive: true },
        select: { id: true },
      }),
      tx.userSession.findFirst({
        where: { id: a.sessionId, userId: a.id, tenantId: a.tenantId,
          isRevoked: false, expiresAt: { gt: new Date() } },
        select: { id: true },
      }),
      tx.tenant.findFirst({
        where: { id: a.tenantId, status: "ACTIVE" },
        select: { id: true },
      }),
    ]);
    if (!user || !session || !tenant) throw denial();
    return operation(tx, a.tenantId);
  }, { timeout: 10000, maxWait: 5000, isolationLevel: "ReadCommitted" });
}

function createModerationService(db = prisma) {
  return {
    async pending(actor, query) {
      const { kind, page } = checkQuery(query);
      return withAuthorizedOwner(db, actor, async (tx, tenantId) => {
        const model = kind === "reviews"
          ? tx.marketplaceProductReview : tx.marketplaceProductComment;
        const where = { tenantId, status: "PENDING" };
        const [total, items] = await Promise.all([
          model.count({ where }),
          model.findMany({
            where,
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            skip: (page - 1) * 20, take: 20,
            select: {
              id: true, productId: true, body: true,
              createdAt: true,
              ...(kind === "reviews" ? { rating: true } : {}),
              customer: { select: { name: true } },
              product: { select: { name: true } },
            },
          }),
        ]);
        return { items, pagination: { page, total, pages: Math.max(1, Math.ceil(total / 20)) } };
      });
    },
    async decide(actor, kind, id, decision) {
      if (!["reviews", "comments"].includes(kind) || !idPattern.test(String(id || "")) ||
          !["APPROVED", "REJECTED"].includes(decision)) {
        throw denial("FEEDBACK_DECISION_INVALID", 400);
      }
      return withAuthorizedOwner(db, actor, async (tx, tenantId) => {
        const model = kind === "reviews"
          ? tx.marketplaceProductReview : tx.marketplaceProductComment;
        const changed = await model.updateMany({
          where: { id, tenantId, status: "PENDING" },
          data: { status: decision },
        });
        if (changed.count !== 1) throw denial("FEEDBACK_PENDING_NOT_FOUND", 404);
        return { id, kind, status: decision };
      });
    },
  };
}

const service = createModerationService();
function respond(res, error) {
  const status = Number(error?.status);
  if (Number.isInteger(status) && status >= 400 && status < 500) {
    return res.status(status).json({ code: error.code });
  }
  console.error("Feedback moderation failed:", error);
  return res.status(503).json({ code: "FEEDBACK_MODERATION_UNAVAILABLE" });
}
const gated = (handler) => async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  if (process.env.MARKETPLACE_PRODUCT_FEEDBACK_ENABLED !== "true") {
    return res.status(503).json({ code: "MARKETPLACE_FEEDBACK_NOT_ENABLED" });
  }
  try { return res.json(await handler(req)); }
  catch (error) { return respond(res, error); }
};
module.exports = {
  checkActor, checkQuery, createModerationService, withAuthorizedOwner,
  list: gated(req => service.pending(req.user, req.query)),
  approve: gated(req => service.decide(req.user, req.params.kind, req.params.id, "APPROVED")),
  reject: gated(req => service.decide(req.user, req.params.kind, req.params.id, "REJECTED")),
};
