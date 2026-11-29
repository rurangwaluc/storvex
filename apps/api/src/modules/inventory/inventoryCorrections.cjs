"use strict";

// STORVEX_C01_CORRECTIONS_TRANSACTION_V1

const crypto = require("node:crypto");
const costing = require("./inventoryCostTransaction.cjs");

const KINDS = new Set([
  "STOCK_QUANTITY",
  "SELLING_PRICE",
  "PURCHASE_COST"
]);

const QUANTITY_REASONS = new Set([
  "PHYSICAL_COUNT",
  "PREVIOUS_ENTRY_ERROR",
  "MISSED_MOVEMENT",
  "DUPLICATE_MOVEMENT",
  "WRONG_BRANCH_ALLOCATION",
  "OTHER"
]);

function fail(code) {
  throw Object.assign(new Error(code), { code });
}

function owner(actor) {
  return actor?.isOwner === true &&
    actor?.role === "OWNER";
}

function authorize(actor, scope, kind, decision=false) {
  if (
    !actor?.tenantId ||
    !actor?.userId ||
    actor.tenantId !== scope.tenantId ||
    !scope.branchId
  ) fail("CORRECTION_FORBIDDEN");

  if (
    actor.canViewAllBranches !== true &&
    !Array.isArray(actor.allowedBranchIds)
  ) fail("CORRECTION_BRANCH_FORBIDDEN");

  if (
    actor.canViewAllBranches !== true &&
    !actor.allowedBranchIds.includes(scope.branchId)
  ) fail("CORRECTION_BRANCH_FORBIDDEN");

  if (decision && !owner(actor)) {
    fail("CORRECTION_OWNER_REQUIRED");
  }

  if (kind === "PURCHASE_COST" && !owner(actor)) {
    fail("CORRECTION_OWNER_REQUIRED");
  }

  if (!owner(actor) && actor.canRequest !== true) {
    fail("CORRECTION_FORBIDDEN");
  }
}

function text(value,max,required=true) {
  const result = typeof value === "string"
    ? value.trim() : "";

  if ((required && !result) || result.length > max) {
    fail("INVALID_CORRECTION_TEXT");
  }

  return result || null;
}

function decimal(value) {
  if (
    typeof value !== "string" ||
    !/^\d{1,18}(?:\.\d{1,6})?$/.test(value)
  ) fail("INVALID_CORRECTION_VALUE");

  const [whole,fraction=""] = value.split(".");

  return BigInt(whole)*1000000n +
    BigInt(fraction.padEnd(6,"0"));
}

function fixed(value) {
  const n = decimal(value);

  return String(n/1000000n)+"."+
    String(n%1000000n).padStart(6,"0");
}

function quantity(value) {
  const n = decimal(value);

  if (n%1000000n !== 0n || n>2147483647000000n) {
    fail("INVALID_CORRECTION_QUANTITY");
  }

  return Number(n/1000000n);
}

function validate(input) {
  if (!KINDS.has(input.kind)) {
    fail("INVALID_CORRECTION_KIND");
  }

  const result = {
    kind: input.kind,
    productId: text(input.productId,200),
    requestedValue: fixed(input.requestedValue),
    reason: text(input.reason,100),
    explanation: text(input.explanation,2000),
    evidenceReference: text(
      input.evidenceReference,250,false
    )
  };

  if (result.kind === "STOCK_QUANTITY") {
    quantity(result.requestedValue);

    if (!QUANTITY_REASONS.has(result.reason)) {
      fail("INVALID_CORRECTION_REASON");
    }
  } else {
    // Product reference prices remain Float fields.
    // Reject values that cannot round-trip safely.
    const n = Number(result.requestedValue);

    if (
      !Number.isFinite(n) ||
      n > Number.MAX_SAFE_INTEGER/1000000 ||
      n.toFixed(6) !== result.requestedValue
    ) fail("PRICE_PRECISION_UNSUPPORTED");
  }

  if (
    result.kind === "PURCHASE_COST" &&
    !result.evidenceReference
  ) fail("CORRECTION_EVIDENCE_REQUIRED");

  return result;
}

async function readCurrent(tx,scope,productId,kind) {
  const rows = await tx.$queryRaw`
    SELECT
      i."qtyOnHand",
      i."qtyReserved",
      p."costPrice"::text AS cost,
      p."sellPrice"::text AS sell
    FROM "BranchInventory" i
    JOIN "Product" p
      ON p.id=i."productId"
      AND p."tenantId"=i."tenantId"
    JOIN "Branch" b
      ON b.id=i."branchId"
      AND b."tenantId"=i."tenantId"
    WHERE i."tenantId"=${scope.tenantId}
      AND i."branchId"=${scope.branchId}
      AND i."productId"=${productId}
      AND p."isActive"=true
    FOR UPDATE OF i
  `;

  if (rows.length !== 1) {
    fail("CORRECTION_PRODUCT_NOT_FOUND");
  }

  const current=rows[0];

  if (kind !== "STOCK_QUANTITY") {
    const locked=await tx.$queryRaw`
      SELECT
        "costPrice"::text AS cost,
        "sellPrice"::text AS sell
      FROM "Product"
      WHERE id=${productId}
        AND "tenantId"=${scope.tenantId}
        AND "isActive"=true
      FOR UPDATE
    `;

    if (locked.length!==1) {
      fail("CORRECTION_PRODUCT_NOT_FOUND");
    }

    Object.assign(current,locked[0]);
  }

  return {
    ...current,
    value: fixed(
      kind==="STOCK_QUANTITY"
        ? String(current.qtyOnHand)
        : kind==="SELLING_PRICE"
          ? current.sell : current.cost
    )
  };
}

async function audit(tx,actor,scope,id,event,metadata={}) {
  const row=await tx.auditLog.create({
    data:{
      tenantId:scope.tenantId,
      branchId:scope.branchId,
      userId:actor.userId,
      entity:"PRODUCT",
      entityId:metadata.productId,
      action:"PRODUCT_UPDATED",
      metadata:{
        event,
        correctionRequestId:id,
        ...metadata
      }
    },
    select:{id:true}
  });

  if (!row?.id) fail("CORRECTION_AUDIT_REQUIRED");
}

async function submit(tx,actor,scope,input) {
  const data=validate(input);

  authorize(actor,scope,data.kind);

  const current=await readCurrent(
    tx,scope,data.productId,data.kind
  );

  if (current.value===data.requestedValue) {
    fail("CORRECTION_NO_CHANGE");
  }

  if (
    data.kind==="STOCK_QUANTITY" &&
    quantity(data.requestedValue)<current.qtyReserved
  ) fail("CORRECTION_RESERVED_STOCK");

  const id=crypto.randomUUID();

  await tx.$executeRaw`
    INSERT INTO "InventoryCorrectionRequest" (
      "id","tenantId","branchId","productId",
      "requestedById","kind","beforeValue",
      "requestedValue","reason","explanation",
      "evidenceReference"
    ) VALUES (
      ${id},${scope.tenantId},${scope.branchId},
      ${data.productId},${actor.userId},
      ${data.kind},CAST(${current.value} AS numeric),
      CAST(${data.requestedValue} AS numeric),
      ${data.reason},${data.explanation},
      ${data.evidenceReference}
    )
  `;

  await audit(
    tx,actor,scope,id,
    "INVENTORY_CORRECTION_REQUESTED",
    {
      productId:data.productId,
      kind:data.kind
    }
  );

  return {id,status:"PENDING"};
}

async function decide(tx,actor,scope,input) {
  authorize(actor,scope,null,true);

  if (!["APPROVE","REJECT"].includes(input.decision)) {
    fail("INVALID_CORRECTION_DECISION");
  }

  const id=text(input.id,200);

  const rows=await tx.$queryRaw`
    SELECT *,
      "beforeValue"::text AS before,
      "requestedValue"::text AS requested
    FROM "InventoryCorrectionRequest"
    WHERE id=${id}
      AND "tenantId"=${scope.tenantId}
      AND "branchId"=${scope.branchId}
    FOR UPDATE
  `;

  if (rows.length!==1) fail("CORRECTION_NOT_FOUND");

  const request=rows[0];

  if (request.status!=="PENDING") {
    fail("CORRECTION_ALREADY_DECIDED");
  }

  if (input.decision==="REJECT") {
    const note=text(input.note,2000);

    const count=await tx.$executeRaw`
      UPDATE "InventoryCorrectionRequest"
      SET "status"='REJECTED',
          "decidedById"=${actor.userId},
          "decidedAt"=NOW(),
          "decisionNote"=${note}
      WHERE id=${id} AND "status"='PENDING'
    `;

    if (count!==1) fail("CORRECTION_CONFLICT");

    await audit(
      tx,actor,scope,id,
      "INVENTORY_CORRECTION_REJECTED",
      {productId:request.productId,kind:request.kind}
    );

    return {id,status:"REJECTED"};
  }

  const current=await readCurrent(
    tx,scope,request.productId,request.kind
  );

  if (current.value!==fixed(request.before)) {
    fail("CORRECTION_STALE_VALUE");
  }

  let adjustmentId=null;
  let acquisitionUnitCost=null;
  let acquisitionEvidence=null;

  if (request.kind==="STOCK_QUANTITY") {
    if (!costing.COSTING_ACTIVE) {
      fail("HISTORICAL_COSTING_NOT_ACTIVE");
    }


    // STORVEX_C024_STALE_MOVEMENT_GUARD
    // Reject count requests when a recorded stock movement
    // occurred after submission, even if quantity returned
    // to its previous value.

    const movements=await tx.$queryRaw`
      SELECT id
      FROM "StockAdjustment"
      WHERE "tenantId"=${scope.tenantId}
        AND "branchId"=${scope.branchId}
        AND "productId"=${request.productId}
        AND "createdAt">(
        SELECT c."createdAt"
        FROM "InventoryCorrectionRequest" c
        WHERE c.id=${id}
          AND c."tenantId"=${scope.tenantId}
          AND c."branchId"=${scope.branchId}
      )
      LIMIT 1
    `;

    if (movements.length) {
      fail("CORRECTION_STALE_VALUE");
    }

    const requested=quantity(request.requested);
    const delta=requested-current.qtyOnHand;

    if (requested<current.qtyReserved) {
      fail("CORRECTION_RESERVED_STOCK");
    }

    if (!delta) fail("CORRECTION_NO_CHANGE");

    let movement;

    if ([
      "MISSED_MOVEMENT",
      "DUPLICATE_MOVEMENT",
      "WRONG_BRANCH_ALLOCATION"
    ].includes(request.reason)) {
      fail("CORRECTION_ORIGINAL_TRANSACTION_REQUIRED");
    }

    if (delta>0) {
      acquisitionUnitCost=fixed(
        input.acquisitionUnitCost
      );

      acquisitionEvidence=text(
        input.evidenceReference,250
      );

      movement=await costing.applyMovement(
        tx,
        {...scope,productId:request.productId},
        {
          type:"SUPPLIER_RECEIPT",
          quantity:delta,
          unitCost:acquisitionUnitCost
        }
      );
    } else {
      movement=await costing.applyMovement(
        tx,
        {...scope,productId:request.productId},
        {
          type:"STOCK_LOSS",
          quantity:Math.abs(delta)
        }
      );
    }

    const updated=await tx.product.updateMany({
      where:{
        id:request.productId,
        tenantId:scope.tenantId,
        isActive:true,
        ...(delta<0
          ? {stockQty:{gte:Math.abs(delta)}}
          : {})
      },
      data:{stockQty:{increment:delta}}
    });

    if (updated.count!==1) {
      fail("CORRECTION_PRODUCT_CONFLICT");
    }

    const adjustment=await tx.stockAdjustment.create({
      data:{
        ...scope,
        productId:request.productId,
        type:"CORRECTION",
        delta:movement.delta,
        beforeQty:movement.beforeQty,
        afterQty:movement.afterQty,
        reason:request.reason,
        note:"Correction request / "+id,
        createdById:actor.userId,
        unitCostSnapshot:movement.unitCostSnapshot,
        costValueBefore:movement.costValueBefore,
        costValueDelta:movement.costValueDelta,
        costValueAfter:movement.costValueAfter,
        costEvidenceSource:
          "APPROVED_INVENTORY_CORRECTION:"+id
      },
      select:{id:true}
    });

    adjustmentId=adjustment.id;
  } else {
    const field=request.kind==="SELLING_PRICE"
      ? "sellPrice" : "costPrice";

    const updated=await tx.product.updateMany({
      where:{
        id:request.productId,
        tenantId:scope.tenantId,
        isActive:true,
        [field]:Number(current.value)
      },
      data:{
        [field]:Number(request.requested)
      }
    });

    if (updated.count!==1) {
      fail("CORRECTION_PRODUCT_CONFLICT");
    }
  }

  const note=text(input.note,2000,false);

  const changed=await tx.$executeRaw`
    UPDATE "InventoryCorrectionRequest"
    SET "status"='APPLIED',
        "decidedById"=${actor.userId},
        "decidedAt"=NOW(),
        "decisionNote"=${note},
        "stockAdjustmentId"=${adjustmentId},
        "acquisitionUnitCost"=
          CAST(${acquisitionUnitCost} AS numeric),
        "evidenceReference"=COALESCE(
          ${acquisitionEvidence},"evidenceReference"
        )
    WHERE id=${id}
      AND "tenantId"=${scope.tenantId}
      AND "branchId"=${scope.branchId}
      AND "status"='PENDING'
  `;

  if (changed!==1) fail("CORRECTION_CONFLICT");

  await audit(
    tx,actor,scope,id,
    "INVENTORY_CORRECTION_APPLIED",
    {
      productId:request.productId,
      kind:request.kind,
      stockAdjustmentId:adjustmentId
    }
  );

  return {id,status:"APPLIED",adjustmentId};
}

module.exports={
  submit,
  decide,
  authorize,
  validate,
  fixed,
  quantity
};
