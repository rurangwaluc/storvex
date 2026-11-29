"use strict";

const { PrismaClient } = require("@prisma/client");

const ROLE = "storvex_marketplace_seller_draft_http";
const FUNCTION =
  'public."marketplaceSellerRegisterDraft"(text,text,text,text)';
const OLD_FUNCTION =
  'public."marketplaceSellerRegisterDraft"(text,text,text)';

let client;
let verified;

function connectionUrl() {
  const raw =
    process.env.STORVEX_SELLER_DRAFT_DATABASE_URL;
  const primary = process.env.DATABASE_URL;

  if (!raw || !primary) {
    throw new Error("SELLER_DRAFT_DB_NOT_CONFIGURED");
  }

  let a, b;
  try {
    a = new URL(raw);
    b = new URL(primary);
  } catch {
    throw new Error("SELLER_DRAFT_DB_URL_INVALID");
  }

  if (
    !["postgres:", "postgresql:"].includes(a.protocol) ||
    a.username !== ROLE ||
    a.username === b.username ||
    a.hostname !== b.hostname ||
    a.port !== b.port ||
    decodeURIComponent(a.pathname) !==
      decodeURIComponent(b.pathname)
  ) {
    throw new Error("SELLER_DRAFT_DB_URL_INVALID");
  }

  return raw;
}

async function getClient() {
  const url = connectionUrl();

  if (!client) {
    client = new PrismaClient({
      datasources: { db: { url } }
    });
  }

  if (!verified) {
    verified = (async () => {
      const rows = await client.$queryRaw`
        SELECT
          current_user AS role,
          r.rolcanlogin AS login,
          r.rolsuper AS superuser,
          r.rolbypassrls AS bypass_rls,
          r.rolcreaterole AS create_role,
          has_function_privilege(
            current_user,
            ${FUNCTION},
            'EXECUTE'
          ) AS can_register,
          has_function_privilege(
            current_user,
            ${OLD_FUNCTION},
            'EXECUTE'
          ) AS can_register_without_session,
          has_table_privilege(
            current_user,
            'public."MarketplaceSellerSubaccount"',
            'INSERT'
          ) AS direct_seller_insert,
          has_table_privilege(
            current_user,
            'public."MarketplaceSellerSubaccount"',
            'UPDATE'
          ) AS direct_seller_update,
          has_table_privilege(
            current_user,
            'public."MarketplaceSellerSubaccountDraftAudit"',
            'INSERT'
          ) AS direct_audit_insert
        FROM pg_roles r
        WHERE r.rolname=current_user
      `;

      const x = rows[0];

      if (
        rows.length !== 1 ||
        x.role !== ROLE ||
        !x.login ||
        x.superuser ||
        x.bypass_rls ||
        x.create_role ||
        !x.can_register ||
        x.can_register_without_session ||
        x.direct_seller_insert ||
        x.direct_seller_update ||
        x.direct_audit_insert
      ) {
        throw new Error("SELLER_DRAFT_DB_ROLE_INVALID");
      }

      return client;
    })().catch(error => {
      verified = undefined;
      throw error;
    });
  }

  return verified;
}

async function registerDraft({
  accountId, membershipId, tenantId, sessionTokenId
}) {
  const db = await getClient();

  const rows = await db.$queryRaw`
    SELECT public."marketplaceSellerRegisterDraft"(
      ${accountId},
      ${membershipId},
      ${tenantId},
      ${sessionTokenId}
    ) AS result
  `;

  if (
    !Array.isArray(rows) ||
    rows.length !== 1 ||
    rows[0]?.result?.tenantId !== tenantId ||
    rows[0]?.result?.status !== "DRAFT" ||
    rows[0]?.result?.reviewOnly !== true ||
    rows[0]?.result?.financialOperationsEnabled !== false
  ) {
    throw new Error("SELLER_DRAFT_RESULT_INVALID");
  }

  return rows[0].result;
}

module.exports = Object.freeze({ registerDraft });
