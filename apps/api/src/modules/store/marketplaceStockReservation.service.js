"use strict";
// Internal transaction primitive. Call ONLY after authenticated authorization,
// locked order validation, branch eligibility and active-reservation checks.
// The caller owns the serializable transaction, rollback and order transition.
// This primitive never initiates payment or grants seller authority.
async function reserveMarketplaceStockInTransaction({
  tx, tenantId, requestId, current, fulfilmentBranch,
  lockProductInventory, buildInventoryAllocations, createBusinessError, Prisma,
}) {
  const allAllocations = [];

  for (
    const item of current.items
  ) {
    const inventories =
      await lockProductInventory(
        tx,
        tenantId,
        item.productId,
        fulfilmentBranch.id,
      );

    const allocation =
      buildInventoryAllocations(
        {
          inventories,
          requestedQuantity:
            item.quantity,
        },
      );

    if (!allocation.complete) {
      throw createBusinessError(
        `${item.productTitleSnapshot} does not have enough available stock at ${fulfilmentBranch.name}.`,
        409,
        "MARKETPLACE_REQUEST_INSUFFICIENT_STOCK",
        {
          productId:
            item.productId,
          productName:
            item.productTitleSnapshot,
          requested:
            item.quantity,
          available:
            allocation.available,
          missing:
            allocation.missing,
        },
      );
    }

    allocation.allocations.forEach(
      (entry) => {
        allAllocations.push({
          ...entry,
          requestItemId:
            item.id,
        });
      },
    );
  }

  for (
    const allocation of
    allAllocations
  ) {
    // Atomic inventory ceiling at the write boundary, in addition
    // to the locked-row allocation read and serializable transaction.
    // The branch row must belong to this checkout tenant and product.
    const updatedInventory = await tx.$queryRaw(
      Prisma.sql`
        UPDATE "BranchInventory"
        SET "qtyReserved" = "qtyReserved" + ${allocation.quantity},
            "updatedAt" = NOW()
        WHERE "id" = ${allocation.inventoryId}
          AND "tenantId" = ${tenantId}
          AND "branchId" = ${allocation.branchId}
          AND "productId" = ${allocation.productId}
          AND "qtyReserved" >= 0
          AND "qtyOnHand" - "qtyReserved" >= ${allocation.quantity}
        RETURNING "id"
      `,
    );
    if (updatedInventory.length !== 1) {
      throw createBusinessError(
        "Reserved stock is no longer available at this branch.",
        409,
        "MARKETPLACE_REQUEST_INSUFFICIENT_STOCK",
      );
    }
  }

  await tx
    .marketplaceRequestReservation
    .createMany({
      data:
        allAllocations.map(
          (allocation) => ({
            tenantId,
            requestId,
            requestItemId:
              allocation.requestItemId,
            productId:
              allocation.productId,
            branchId:
              allocation.branchId,
            quantity:
              allocation.quantity,
          }),
        ),
    });

  return allAllocations;
}
module.exports = { reserveMarketplaceStockInTransaction };
