"use strict";

const {
  calculateRequestPayableDraft,
} = require("./marketplaceSellerPayableEvidenceDraft");

function required(value, name) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${name} required`);
  }
  return value;
}

async function readSellerPayableDraft({
  tx,
  tenantId,
  requestId,
  sellerPayableAccountCode,
}) {
  required(tenantId, "tenantId");
  required(requestId, "requestId");
  required(sellerPayableAccountCode, "sellerPayableAccountCode");

  if (
    !tx ||
    typeof tx.marketplaceLedgerEvent?.findMany !== "function" ||
    typeof tx.marketplaceCommissionPolicy?.findMany !== "function"
  ) {
    throw new Error("Prisma transaction with finance models required");
  }

  const events = await tx.marketplaceLedgerEvent.findMany({
    where: {
      tenantId,
      requestId,
      currency: "RWF",
      status: "POSTED",
    },
    include: { entries: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });

  if (!Array.isArray(events) || events.length === 0) {
    throw new Error("No posted ledger evidence");
  }

  const policies = await tx.marketplaceCommissionPolicy.findMany({
    where: {
      tenantId,
      currency: "RWF",
      countryCode: "RW",
      status: "APPROVED",
    },
    orderBy: [{ version: "desc" }],
    take: 2,
  });

  if (!Array.isArray(policies) || policies.length !== 1) {
    throw new Error("Unambiguous approved policy required");
  }

  const policy = policies[0];

  if (
    policy.tenantId !== tenantId ||
    policy.currency !== "RWF" ||
    policy.countryCode !== "RW" ||
    policy.status !== "APPROVED" ||
    !(policy.approvedAt instanceof Date) ||
    Number.isNaN(policy.approvedAt.getTime()) ||
    !policy.approvedByPlatformUserId
  ) {
    throw new Error("Invalid approved policy record");
  }

  const normalizedEvents = events.map(event => {
    if (
      event.tenantId !== tenantId ||
      event.requestId !== requestId ||
      event.currency !== "RWF" ||
      event.status !== "POSTED" ||
      !(event.postedAt instanceof Date) ||
      Number.isNaN(event.postedAt.getTime()) ||
      !Array.isArray(event.entries)
    ) {
      throw new Error("Invalid posted ledger record");
    }

    return {
      id: event.id,
      eventReference: event.eventReference,
      tenantId: event.tenantId,
      requestId: event.requestId,
      currency: event.currency,
      status: event.status,
      postedAt: event.postedAt,
      entries: event.entries.map(entry => ({
        id: entry.id,
        eventId: entry.eventId,
        tenantId: entry.tenantId,
        accountCode: entry.accountCode,
        side: entry.side,
        amount: entry.amount,
      })),
    };
  });

  const result = calculateRequestPayableDraft({
    tenantId,
    requestId,
    currency: "RWF",
    policy,
    ledgerEvents: normalizedEvents,
    sellerPayableAccountCode,
  });

  return Object.freeze({
    ...result,
    source: "PRISMA_TRANSACTION_READ",
    authoritativeEvidenceVerified: false,
    settlementApprovalAllowed: false,
    payoutAllowed: false,
  });
}

module.exports = { readSellerPayableDraft };
