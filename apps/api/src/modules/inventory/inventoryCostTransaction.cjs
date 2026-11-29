"use strict";

// STORVEX_S04D_ATOMIC_COST_TRANSACTION_V1

const cost = require("./inventoryCostEngine.cjs");

async function lockInventory(tx, scope) {
  const {tenantId, branchId, productId} = scope;

  if (![tenantId, branchId, productId].every(
    v => typeof v === "string" && v.trim()
  )) {
    throw new Error("INVENTORY_COST_SCOPE_REQUIRED");
  }

  const rows = await tx.$queryRaw`
    SELECT "id", "qtyOnHand", "qtyReserved",
           "inventoryCostBalance"::text AS balance
    FROM "BranchInventory"
    WHERE "tenantId" = ${tenantId}
      AND "branchId" = ${branchId}
      AND "productId" = ${productId}
    FOR UPDATE
  `;

  if (rows.length !== 1) {
    throw new Error("COSTED_INVENTORY_NOT_FOUND");
  }

  const row = rows[0];

  if (
    !Number.isInteger(row.qtyOnHand) ||
    !Number.isInteger(row.qtyReserved) ||
    row.qtyOnHand < 0 ||
    row.qtyReserved < 0 ||
    row.qtyReserved > row.qtyOnHand
  ) {
    throw new Error("INVALID_INVENTORY_STATE");
  }

  return row;
}

async function applyMovement(tx, scope, movement) {
  const row = await lockInventory(tx, scope);

  const beforeQty = row.qtyOnHand;
  const quantity = movement.quantity;

  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    throw new Error("INVALID_MOVEMENT_QUANTITY");
  }

  let balance = row.balance;

  if (balance == null) {
    if (beforeQty !== 0) {
      throw new Error("OPENING_COST_EVIDENCE_REQUIRED");
    }
    balance = "0.000000";
  }

  // STORVEX_S04D4B_COST_RECOVERY
  let afterReserved = row.qtyReserved;
  let afterQty;
  let snapshot;
  let evidence;

  if (movement.type === "SUPPLIER_RECEIPT") {
    afterQty = beforeQty + quantity;

    snapshot = cost.receive({
      beforeQty,
      balance,
      receivedQty: quantity,
      unitCost: movement.unitCost
    });

    evidence = "SUPPLIER_ACQUISITION_COST";

  } else if (movement.type === "EXACT_COST_RECOVERY") {
    afterQty = beforeQty + quantity;

    snapshot = cost.recover({
      beforeQty,
      balance,
      receivedQty: quantity,
      recoveredCost: movement.recoveredCost
    });

    evidence = "ORIGINAL_COST_RECOVERY";

  } else if (
    movement.type === "SALE_ISSUE" ||
    movement.type === "STOCK_LOSS" ||
    movement.type === "RESERVED_SALE_ISSUE"
  ) {
    if (movement.type === "RESERVED_SALE_ISSUE") {
      if (row.qtyReserved < quantity) {
        throw new Error("INSUFFICIENT_RESERVED_STOCK");
      }
      afterReserved -= quantity;
    }
    afterQty = beforeQty - quantity;

    if (afterQty < afterReserved) {
      throw new Error("INSUFFICIENT_AVAILABLE_STOCK");
    }

    snapshot = cost.issue({
      beforeQty,
      balance,
      issuedQty: quantity
    });

    evidence = "MOVING_WEIGHTED_AVERAGE";

  } else {
    throw new Error("UNSUPPORTED_COST_MOVEMENT");
  }

  const updated = await tx.$queryRaw`
    UPDATE "BranchInventory"
    SET "qtyOnHand" = ${afterQty},
        "qtyReserved" = ${afterReserved},
        "inventoryCostBalance" =
          CAST(${snapshot.costValueAfter} AS numeric),
        "updatedAt" = NOW()
    WHERE "id" = ${row.id}
      AND "tenantId" = ${scope.tenantId}
      AND "branchId" = ${scope.branchId}
      AND "productId" = ${scope.productId}
      AND "qtyOnHand" = ${beforeQty}
      AND "qtyReserved" = ${row.qtyReserved}
      AND "qtyReserved" >= 0
      AND ${afterReserved} <= ${afterQty}
      AND "inventoryCostBalance" IS NOT DISTINCT FROM
          CAST(${row.balance} AS numeric)
    RETURNING "id"
  `;

  if (updated.length !== 1) {
    throw new Error("COSTED_INVENTORY_CONFLICT");
  }

  return {
    beforeQty,
    afterQty,
    delta: afterQty - beforeQty,
    ...snapshot,
    costEvidenceSource: evidence
  };
}


// STORVEX_S04D3_SUPPLIER_COSTING
// Activation requires complete stock-writer coverage.
// STORVEX_LOCAL_HISTORICAL_COSTING_ACTIVATION
// Explicitly restricted to the local development database.
const COSTING_ACTIVE = (() => {
  if (
    process.env.STORVEX_LOCAL_HISTORICAL_COSTING !== "true" ||
    process.env.NODE_ENV === "production"
  ) return false;

  try {
    const url = new URL(process.env.DATABASE_URL || "");

    return (
      ["localhost", "127.0.0.1", "::1", "[::1]"]
        .includes(url.hostname) &&
      decodeURIComponent(url.pathname.slice(1)) === "storvex_local" &&
      (url.searchParams.get("schema") || "public") === "public"
    );
  } catch {
    return false;
  }
})();

async function receiveSupplierStock(tx, scope, input) {
  const item = await tx.supplierSupplyItem.findFirst({
    where: {
      id: input.supplyItemId,
      tenantId: scope.tenantId,
      productId: scope.productId
    },
    select: {
      id: true,
      supplyId: true,
      quantity: true,
      buyPrice: true
    }
  });

  if (!item) {
    throw new Error("SUPPLIER_COST_EVIDENCE_NOT_FOUND");
  }

  const supply = await tx.supplierSupply.findFirst({
    where: {
      id: item.supplyId,
      tenantId: scope.tenantId,
      branchId: scope.branchId
    },
    select: {id: true}
  });

  if (!supply) {
    throw new Error("SUPPLIER_COST_SCOPE_MISMATCH");
  }

  if (input.newProduct === true) {
    await tx.branchInventory.createMany({
      data: [{
        ...scope,
        qtyOnHand: 0,
        qtyReserved: 0
      }],
      skipDuplicates: true
    });
  }

  const movement = await applyMovement(tx, scope, {
    type: "SUPPLIER_RECEIPT",
    quantity: item.quantity,
    unitCost: String(item.buyPrice)
  });

  return {
    ...movement,
    reason: "SUPPLIER_DELIVERY",
    costEvidenceSource: "SUPPLIER_SUPPLY_ITEM:" + item.id
  };
}

async function openBalance(tx, scope, input) {
  const actor = input.actor;

  if (
    actor?.isOwner !== true ||
    actor.tenantId !== scope.tenantId
  ) {
    throw new Error("OWNER_AUTHORITY_REQUIRED");
  }

  const userId = actor.userId || actor.id;
  const reference = String(input.evidenceReference || "").trim();

  if (!userId || !reference || reference.length > 250) {
    throw new Error("OPENING_COST_EVIDENCE_REQUIRED");
  }

  if (typeof input.unitCost !== "string") {
    throw new Error("EXACT_OPENING_COST_REQUIRED");
  }

  if (!input.auditAction) {
    throw new Error("AUDIT_ACTION_REQUIRED");
  }

  const row = await lockInventory(tx, scope);

  if (row.balance !== null) {
    throw new Error("OPENING_BALANCE_ALREADY_ESTABLISHED");
  }

  // STORVEX_S06_OPENING_BALANCE_API
  if (
    !Number.isSafeInteger(input.expectedQuantity) ||
    input.expectedQuantity < 0 ||
    input.expectedQuantity !== row.qtyOnHand
  ) {
    throw new Error("OPENING_QUANTITY_CHANGED");
  }

  const balance = cost.opening({
    qty: row.qtyOnHand,
    unitCost: input.unitCost
  });

  const updated = await tx.$queryRaw`
    UPDATE "BranchInventory"
    SET "inventoryCostBalance" = CAST(${balance} AS numeric),
        "updatedAt" = NOW()
    WHERE "id" = ${row.id}
      AND "tenantId" = ${scope.tenantId}
      AND "branchId" = ${scope.branchId}
      AND "productId" = ${scope.productId}
      AND "qtyOnHand" = ${row.qtyOnHand}
      AND "inventoryCostBalance" IS NULL
    RETURNING "id"
  `;

  if (updated.length !== 1) {
    throw new Error("OPENING_COST_CONFLICT");
  }

  const audit = await tx.auditLog.create({
    data: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      userId,
      entity: "PRODUCT",
      entityId: scope.productId,
      action: input.auditAction,
      metadata: {
        event: "INVENTORY_OPENING_COST_ESTABLISHED",
        quantity: row.qtyOnHand,
        unitCost: input.unitCost,
        inventoryCostBalance: balance,
        evidenceReference: reference
      }
    },
    select: {id: true}
  });

  if (!audit?.id) {
    throw new Error("OPENING_COST_AUDIT_REQUIRED");
  }

  return {
    quantity: row.qtyOnHand,
    inventoryCostBalance: balance,
    auditId: audit.id
  };
}

module.exports = {
  applyMovement,
  receiveSupplierStock,
  openBalance,
  COSTING_ACTIVE
};

