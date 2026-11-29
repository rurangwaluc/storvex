"use strict";
const { createHmac, randomUUID } = require("node:crypto");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLE = "storvex_marketplace_approval_http";
function respond(res, status, code) {
  res.set("Cache-Control", "no-store");
  return res.status(status).json({ code });
}
function createWeb05ApprovalHandler({ makeProvider, now = () => Date.now() } = {}) {
  return async function approveCommission(req, res) {
    res.set("Cache-Control", "no-store");
    if (process.env.STORVEX_COMMISSION_APPROVAL_HTTP_ENABLED !== "true" || typeof makeProvider !== "function")
      return respond(res, 503, "MARKETPLACE_COMMISSION_APPROVAL_NOT_ENABLED");
    const actor = req.marketplaceCommissionApprovalActor;
    const id = req.params?.policyId;
    const body = req.body;
    if (!actor || actor.platformUserId !== req.platformUser?.id ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(actor.platformUserId || "") ||
      actor.role !== "PLATFORM_OWNER" || actor.transactionRevalidationRequired !== true ||
      actor.approvalAuthorized !== false || req.platformUser?.isActive !== true)
      return respond(res, 403, "MARKETPLACE_COMMISSION_APPROVAL_DENIED");
    if (!UUID.test(id || "")) return respond(res, 400, "MARKETPLACE_COMMISSION_POLICY_ID_INVALID");
    if (!body || Array.isArray(body) || typeof body !== "object" ||
      Object.keys(body).sort().join(",") !== "confirmation,policyId,tenantId" ||
      body.confirmation !== "APPROVE_5_PERCENT" || body.policyId !== id || !UUID.test(body.tenantId || ""))
      return respond(res, 400, "MARKETPLACE_COMMISSION_EXPLICIT_CONFIRMATION_REQUIRED");
    // Signing key MUST be provisioned independently of the restricted DB login.
    const keyHex = process.env.STORVEX_COMMISSION_APPROVAL_PROOF_KEY_HEX;
    if (!/^[0-9a-f]{64,}$/i.test(keyHex || "") || keyHex.length % 2 !== 0)
      return respond(res, 503, "MARKETPLACE_COMMISSION_APPROVAL_PROOF_NOT_READY");
    const key = Buffer.from(keyHex, "hex");
    if (key.length < 32) return respond(res, 503, "MARKETPLACE_COMMISSION_APPROVAL_PROOF_NOT_READY");
    let provider;
    try {
      provider = await makeProvider();
      const result = await provider.$transaction(async tx => {
        const roles = await tx.$queryRaw`
          SELECT current_user::text AS "dbRole", session_user::text AS "sessionRole",
            current_database()::text AS "databaseName", r.rolsuper AS "superuser",
            r.rolbypassrls AS "bypassRls",
            has_function_privilege(current_user,
              'public."marketplaceWeb05ApproveWithProof"(text,text,text,text,bigint,text)',
              'EXECUTE') AS "canExecute"
          FROM pg_catalog.pg_roles r WHERE r.rolname = current_user
        `;
        const role = roles[0];
        if (roles.length !== 1 || role.dbRole !== ROLE || role.sessionRole !== ROLE ||
          role.databaseName !== "storvex_local" || role.superuser !== false ||
          role.bypassRls !== false || role.canExecute !== true) throw new Error("UNSAFE_APPROVAL_ROLE");
        const expires = Math.floor(now() / 1000) + 90;
        const nonce = randomUUID();
        const canonical = ["STORVEX_WEB05_APPROVAL_V1", actor.platformUserId,
          body.tenantId, id, nonce, String(expires)].join("\n");
        const signature = createHmac("sha256", key).update(canonical, "utf8").digest("hex");
        const rows = await tx.$queryRaw`
          SELECT public."marketplaceWeb05ApproveWithProof"(
            ${id}::text, ${body.tenantId}::text, ${actor.platformUserId}::text,
            ${nonce}::text, ${BigInt(expires)}::bigint, ${signature}::text
          ) AS "policyId"
        `;
        if (rows.length !== 1 || rows[0].policyId !== id) throw new Error("APPROVAL_RESULT_INVALID");
        return rows[0];
      }, { maxWait: 3000, timeout: 10000 });
      if (result.policyId !== id) throw new Error("APPROVAL_RESULT_INVALID");
      return res.status(200).json({ policyId: id, status: "APPROVED" });
    } catch {
      return respond(res, 503, "MARKETPLACE_COMMISSION_APPROVAL_FAILED");
    } finally {
      if (provider?.$disconnect) { try { await provider.$disconnect(); } catch {} }
    }
  };
}
module.exports = Object.freeze({ createWeb05ApprovalHandler });
