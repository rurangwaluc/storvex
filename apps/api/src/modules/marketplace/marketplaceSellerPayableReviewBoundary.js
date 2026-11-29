"use strict";

const {
  readSellerPayableDraft,
} = require("./marketplaceSellerPayableReaderDraft");

function requireIdentifier(value, name) {
  if (typeof value !== "string" ||
      !value.trim() ||
      value !== value.trim()) {
    throw new TypeError(`${name} must be a nonempty identifier`);
  }
  return value;
}

/*
 * Server-configured, REVIEW-ONLY evidence boundary.
 *
 * The account code is fixed when this boundary is constructed.
 * Request callers cannot override it.
 *
 * The supplied code is NOT considered authoritative until a
 * separately reviewed financial account registry is approved.
 *
 * tx must come from an independently authorized server-side
 * Prisma transaction. This module does not grant permissions,
 * create a database connection or verify that authorization.
 */
function createSellerPayableReviewBoundary({
  serverConfiguredAccountCode,
} = {}) {
  const accountCode = requireIdentifier(
    serverConfiguredAccountCode,
    "serverConfiguredAccountCode"
  );

  async function read(input) {
    if (!input ||
        typeof input !== "object" ||
        Array.isArray(input)) {
      throw new TypeError("Read parameters required");
    }

    const allowed = new Set(["tx", "tenantId", "requestId"]);

    for (const key of Object.keys(input)) {
      if (!allowed.has(key)) {
        throw new TypeError(`Unexpected read parameter: ${key}`);
      }
    }

    const tenantId = requireIdentifier(input.tenantId, "tenantId");
    const requestId = requireIdentifier(input.requestId, "requestId");

    const result = await readSellerPayableDraft({
      tx: input.tx,
      tenantId,
      requestId,
      sellerPayableAccountCode: accountCode,
    });

    return Object.freeze({
      ...result,
      authoritativeEvidenceVerified: false,
      settlementApprovalAllowed: false,
      payoutAllowed: false,
    });
  }

  return Object.freeze({read});
}

module.exports = Object.freeze({
  createSellerPayableReviewBoundary,
});
