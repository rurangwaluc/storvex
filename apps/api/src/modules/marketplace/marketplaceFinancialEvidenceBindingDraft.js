"use strict";

/*
 * DB-01 / REVIEW ONLY
 *
 * Proposed evidence-snapshot contract.
 *
 * This is not a trusted account registry, authorization
 * mechanism, or proof that database records are authentic.
 *
 * A future separately approved financial writer must create
 * immutable evidence using an approved schema.
 *
 * No financial operation may be enabled from this result.
 */

function fail(message) {
  throw new Error(`FINANCIAL_EVIDENCE_BINDING: ${message}`);
}

function identifier(value, field) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value !== value.trim()
  ) {
    fail(`${field} invalid`);
  }

  return value;
}

function timestamp(value, field) {
  if (!(value instanceof Date) ||
      !Number.isFinite(value.getTime())) {
    fail(`${field} invalid`);
  }

  return value.getTime();
}

function bindFinancialEvidenceDraft({
  tenantId,
  requestId,
  sellerPayableAccountCode,
  policy,
  ledgerEvents,
} = {}) {
  identifier(tenantId, "tenantId");
  identifier(requestId, "requestId");
  identifier(sellerPayableAccountCode, "accountCode");

  if (!policy || typeof policy !== "object") {
    fail("policy missing");
  }

  identifier(policy.id, "policy.id");

  if (
    policy.tenantId !== tenantId ||
    policy.countryCode !== "RW" ||
    policy.currency !== "RWF" ||
    policy.status !== "APPROVED" ||
    policy.commissionBase !== "ITEM_SUBTOTAL" ||
    !Number.isSafeInteger(policy.version) ||
    policy.version < 1 ||
    !Number.isSafeInteger(policy.rateBps) ||
    policy.rateBps < 0 ||
    policy.rateBps > 10000 ||
    !policy.approvedByPlatformUserId
  ) {
    fail("approved policy mismatch");
  }

  const approvedAt = timestamp(
    policy.approvedAt, "policy.approvedAt"
  );

  const effectiveFrom = timestamp(
    policy.effectiveFrom, "policy.effectiveFrom"
  );

  if (effectiveFrom < approvedAt) {
    fail("policy effective before approval");
  }

  if (!Array.isArray(ledgerEvents) ||
      ledgerEvents.length === 0) {
    fail("posted ledger events required");
  }

  const seenEvents = new Set();

  for (const event of ledgerEvents) {
    if (
      !event ||
      typeof event !== "object" ||
      event.tenantId !== tenantId ||
      event.requestId !== requestId ||
      event.currency !== "RWF" ||
      event.countryCode !== "RW" ||
      event.status !== "POSTED"
    ) {
      fail("ledger scope mismatch");
    }

    identifier(event.id, "event.id");

    if (seenEvents.has(event.id)) {
      fail("duplicate ledger event");
    }

    seenEvents.add(event.id);

    const postedAt = timestamp(
      event.postedAt, "event.postedAt"
    );

    if (postedAt < effectiveFrom) {
      fail("event predates policy effectiveness");
    }

    const snapshot = event.sourceSnapshot;

    if (
      !snapshot ||
      typeof snapshot !== "object" ||
      Array.isArray(snapshot)
    ) {
      fail("policy snapshot missing");
    }

    if (
      snapshot.tenantId !== tenantId ||
      snapshot.requestId !== requestId ||
      snapshot.commissionPolicyId !== policy.id ||
      snapshot.commissionPolicyVersion !== policy.version ||
      snapshot.sellerPayableAccountCode !==
        sellerPayableAccountCode ||
      snapshot.currency !== "RWF" ||
      snapshot.countryCode !== "RW" ||
      snapshot.commissionBase !== policy.commissionBase ||
      snapshot.rateBps !== policy.rateBps
    ) {
      fail("policy or account snapshot mismatch");
    }
  }

  /*
   * Structural consistency is not evidence authenticity.
   * The snapshot fields above are a proposed draft.
   */

  return Object.freeze({
    tenantId,
    requestId,
    currency: "RWF",
    commissionPolicyId: policy.id,
    commissionPolicyVersion: policy.version,
    checkedLedgerEventCount: seenEvents.size,
    structuralBindingVerified: true,
    authoritativeEvidenceVerified: false,
    settlementApprovalAllowed: false,
    payoutAllowed: false,
  });
}

module.exports = Object.freeze({
  bindFinancialEvidenceDraft,
});
