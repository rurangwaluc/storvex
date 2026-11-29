"use strict";

// STORVEX_S04D5G_AUDIT_METADATA_CONFIDENTIALITY

const QUANTITY_FIELDS = new Set([
  "quantity",
  "delta",
  "beforeQty",
  "afterQty",
  "globalAfterQty",
  "branchStockQty",
  "stockQty",
  "qtyOnHand",
  "qtyReserved",
]);

const BOOLEAN_FIELDS = new Set([
  "isActive",
  "isDraft",
  "isCancelled",
]);

const STOCK_REASONS = new Set([
  "SUPPLIER_DELIVERY",
  "CUSTOMER_RETURN",
  "BRANCH_TRANSFER_RECEIVED",
  "OPENING_STOCK",
  "FOUND_STOCK",
  "OTHER",
]);

function visibleAuditMetadata(metadata, canViewFull = false) {
  if (metadata == null) return null;

  if (canViewFull === true) return metadata;

  if (
    typeof metadata !== "object" ||
    Array.isArray(metadata)
  ) return null;

  const safe = {};

  for (const [key, value] of Object.entries(metadata)) {
    if (
      QUANTITY_FIELDS.has(key) &&
      Number.isSafeInteger(value)
    ) {
      safe[key] = value;
    }

    if (
      BOOLEAN_FIELDS.has(key) &&
      typeof value === "boolean"
    ) {
      safe[key] = value;
    }

    if (
      key === "type" &&
      ["RESTOCK", "LOSS", "CORRECTION"].includes(value)
    ) {
      safe[key] = value;
    }

    if (
      key === "reason" &&
      STOCK_REASONS.has(value)
    ) {
      safe[key] = value;
    }

    if (
      key === "event" &&
      value === "STOCK_ADJUSTED"
    ) {
      safe[key] = value;
    }
  }

  return Object.keys(safe).length ? safe : null;
}

module.exports = { visibleAuditMetadata };
