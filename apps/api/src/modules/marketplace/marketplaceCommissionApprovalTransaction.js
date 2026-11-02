"use strict";

/*
 * STORVEX Marketplace commission approval authority.
 *
 * This check runs inside the caller's existing PostgreSQL
 * transaction. It locks the current PlatformUser row.
 *
 * It does not authenticate HTTP requests and must only
 * receive an actor established by platform authentication.
 *
 * It grants no financial posting or commission approval.
 */

const ID = /^[A-Za-z0-9_-]{1,128}$/;

function deny() {
  const error = new Error(
    "MARKETPLACE_COMMISSION_APPROVAL_AUTHORITY_DENIED"
  );
  error.code =
    "MARKETPLACE_COMMISSION_APPROVAL_AUTHORITY_DENIED";
  throw error;
}

async function inspectCommissionApprovalAuthority({
  tx,
  actor,
} = {}) {
  if (
    typeof tx?.$queryRaw !== "function" ||
    !actor ||
    typeof actor.platformUserId !== "string" ||
    !ID.test(actor.platformUserId) ||
    actor.role !== "PLATFORM_OWNER" ||
    actor.transactionRevalidationRequired !== true ||
    actor.approvalAuthorized !== false
  ) {
    deny();
  }

  let rows;

  try {
    rows = await tx.$queryRaw`
      SELECT
        p.id,
        p.role::text AS "role",
        p."isActive" AS "isActive"
      FROM public."platform_users" p
      WHERE p.id = ${actor.platformUserId}
      FOR UPDATE OF p
    `;
  } catch {
    deny();
  }

  if (
    !Array.isArray(rows) ||
    rows.length !== 1 ||
    !rows[0] ||
    rows[0].id !== actor.platformUserId ||
    rows[0].role !== "PLATFORM_OWNER" ||
    rows[0].isActive !== true
  ) {
    deny();
  }

  return Object.freeze({
    platformUserId: rows[0].id,
    role: "PLATFORM_OWNER",
    activeStaffRecordLocked: true,
    commissionApprovalAuthorized: false,
    ledgerPostingAuthorized: false,
    reviewOnly: true,
  });
}

module.exports = Object.freeze({
  inspectCommissionApprovalAuthority,
});
