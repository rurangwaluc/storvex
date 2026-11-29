"use strict";
// Platform default approval. Owner authentication and role authorization are
// supplied by the EXISTING guarded marketplace commission routes.
const { createHmac, randomUUID } = require("node:crypto");
const POLICY = "svx_rw_platform_3pct_v1";
const ROLE = "storvex_marketplace_approval_http";
function reject(res, status, code) {
  res.set("Cache-Control", "no-store");
  return res.status(status).json({ code });
}
function createPlatform3PctApprovalHandler({ makeProvider, now = () => Date.now() } = {}) {
  return async function approve(req, res) {
    res.set("Cache-Control", "no-store");
    if (process.env.STORVEX_PLATFORM_3PCT_APPROVAL_HTTP_ENABLED !== "true" || typeof makeProvider !== "function")
      return reject(res, 503, "PLATFORM_3PCT_APPROVAL_DISABLED");
    const actor = req.marketplaceCommissionApprovalActor;
    if (!actor || actor.platformUserId !== req.platformUser?.id ||
        !/^[A-Za-z0-9_-]{1,128}$/.test(actor.platformUserId || "") ||
        req.platformUser?.isActive !== true || actor.role !== "PLATFORM_OWNER" ||
        actor.transactionRevalidationRequired !== true || actor.approvalAuthorized !== false)
      return reject(res, 403, "PLATFORM_3PCT_OWNER_REQUIRED");
    const body = req.body;
    if (req.params?.policyId !== POLICY || !body || Array.isArray(body) ||
        typeof body !== "object" || Object.keys(body).sort().join(",") !== "confirmation,policyId" ||
        body.policyId !== POLICY || body.confirmation !== "APPROVE_STORVEX_RW_RWF_3_PERCENT")
      return reject(res, 400, "PLATFORM_3PCT_EXPLICIT_CONFIRMATION_REQUIRED");
    const keyHex = process.env.STORVEX_COMMISSION_APPROVAL_PROOF_KEY_HEX;
    if (!/^[0-9a-f]{64,}$/i.test(keyHex || "") || keyHex.length % 2)
      return reject(res, 503, "PLATFORM_3PCT_APPROVAL_PROOF_NOT_READY");
    const key = Buffer.from(keyHex, "hex");
    if (key.length < 32) return reject(res, 503, "PLATFORM_3PCT_APPROVAL_PROOF_NOT_READY");
    let db;
    try {
      db = await makeProvider();
      const id = await db.$transaction(async tx => {
        const roles = await tx.$queryRaw`
          SELECT current_user::text AS "dbRole", session_user::text AS "sessionRole",
            current_database()::text AS "databaseName", r.rolsuper AS "superuser",
            r.rolbypassrls AS "bypassRls",
            has_function_privilege(current_user,
              'public."marketplaceApprovePlatform3PctWithProof"(text,text,text,bigint,text)',
              'EXECUTE') AS "canExecute"
          FROM pg_catalog.pg_roles r WHERE r.rolname = current_user
        `;
        const r = roles[0];
        if (roles.length !== 1 || r.dbRole !== ROLE || r.sessionRole !== ROLE ||
            r.databaseName !== "storvex_local" || r.superuser !== false ||
            r.bypassRls !== false || r.canExecute !== true) throw Error("RESTRICTED_APPROVAL_ROLE_REQUIRED");
        const expiry = Math.floor(now() / 1000) + 90;
        const nonce = randomUUID();
        const payload = ["STORVEX_PLATFORM_RW_RWF_3PCT_V1", actor.platformUserId,
          POLICY, nonce, String(expiry)].join("\n");
        const signature = createHmac("sha256", key).update(payload, "utf8").digest("hex");
        const rows = await tx.$queryRaw`
          SELECT public."marketplaceApprovePlatform3PctWithProof"(
            ${POLICY}::text, ${actor.platformUserId}::text, ${nonce}::text,
            ${BigInt(expiry)}::bigint, ${signature}::text) AS "policyId"
        `;
        if (rows.length !== 1 || rows[0].policyId !== POLICY) throw Error("APPROVAL_RESULT_INVALID");
        return rows[0].policyId;
      }, { maxWait: 3000, timeout: 10000 });
      return res.status(200).json({ policyId: id, scope: "PLATFORM", countryCode: "RW",
        currency: "RWF", rateBps: 300, status: "APPROVED" });
    } catch (error) {
      const code = String(error?.code || "UNKNOWN");
      const sqlState = String(error?.meta?.code || "UNKNOWN");
      const detail = String(error?.meta?.message || error?.message || "");
      const reason = detail.match(
        /(?:PLATFORM_3PCT|RESTRICTED_APPROVAL|APPROVAL_RESULT|P[0-9]{4})[A-Z0-9_]*/
      )?.[0] || "UNCLASSIFIED";

      console.error("[STORVEX_PLATFORM_APPROVAL]", {
        code,
        sqlState,
        reason,
      });

      return reject(res, 503, "PLATFORM_3PCT_APPROVAL_FAILED");
    } finally {
      if (db?.$disconnect) { try { await db.$disconnect(); } catch {} }
    }
  };
}
module.exports = Object.freeze({ createPlatform3PctApprovalHandler });
