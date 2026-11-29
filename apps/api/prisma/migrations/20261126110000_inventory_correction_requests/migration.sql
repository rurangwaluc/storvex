BEGIN;

CREATE TABLE "InventoryCorrectionRequest" (
    "id" TEXT PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "decidedById" TEXT,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "beforeValue" DECIMAL(30,6) NOT NULL,
    "requestedValue" DECIMAL(30,6) NOT NULL,
    "reason" TEXT NOT NULL,
    "explanation" TEXT NOT NULL,
    "evidenceReference" TEXT,
    "acquisitionUnitCost" DECIMAL(24,6),
    "decisionNote" TEXT,
    "stockAdjustmentId" TEXT UNIQUE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "svx_correction_kind_valid"
      CHECK ("kind" IN (
        'STOCK_QUANTITY',
        'SELLING_PRICE',
        'PURCHASE_COST'
      )),

    CONSTRAINT "svx_correction_status_valid"
      CHECK ("status" IN (
        'PENDING','APPLIED','REJECTED'
      )),

    CONSTRAINT "svx_correction_values_valid"
      CHECK (
        "beforeValue" >= 0
        AND "requestedValue" >= 0
        AND "beforeValue" <> "requestedValue"
        AND "beforeValue" < 'Infinity'::numeric
        AND "requestedValue" < 'Infinity'::numeric
      ),

    CONSTRAINT "svx_correction_quantity_valid"
      CHECK (
        "kind" <> 'STOCK_QUANTITY'
        OR (
          trunc("beforeValue") = "beforeValue"
          AND trunc("requestedValue") = "requestedValue"
          AND "beforeValue" <= 2147483647
          AND "requestedValue" <= 2147483647
        )
      ),

    CONSTRAINT "svx_correction_explanation_valid"
      CHECK (
        length(btrim("reason")) BETWEEN 1 AND 100
        AND length(btrim("explanation")) BETWEEN 1 AND 2000
      ),

    CONSTRAINT "svx_correction_decision_valid"
      CHECK (
        (
          "status" = 'PENDING'
          AND "decidedById" IS NULL
          AND "decidedAt" IS NULL
          AND "stockAdjustmentId" IS NULL
        )
        OR (
          "status" = 'APPLIED'
          AND "decidedById" IS NOT NULL
          AND "decidedAt" IS NOT NULL
          AND (
            ("kind" = 'STOCK_QUANTITY'
             AND "stockAdjustmentId" IS NOT NULL)
            OR
            ("kind" <> 'STOCK_QUANTITY'
             AND "stockAdjustmentId" IS NULL)
          )
        )
        OR (
          "status" = 'REJECTED'
          AND "decidedById" IS NOT NULL
          AND "decidedAt" IS NOT NULL
          AND "decisionNote" IS NOT NULL
          AND length(btrim("decisionNote")) > 0
          AND "stockAdjustmentId" IS NULL
        )
      ),

    CONSTRAINT "svx_correction_acquisition_valid"
      CHECK (
        "acquisitionUnitCost" IS NULL
        OR (
          "kind" = 'STOCK_QUANTITY'
          AND "requestedValue" > "beforeValue"
          AND "acquisitionUnitCost" >= 0
          AND "acquisitionUnitCost" < 'Infinity'::numeric
          AND "evidenceReference" IS NOT NULL
          AND length(btrim("evidenceReference")) > 0
        )
      )
);

ALTER TABLE "InventoryCorrectionRequest"
  ADD CONSTRAINT "svx_correction_product_fk"
  FOREIGN KEY ("productId","tenantId")
  REFERENCES "Product"("id","tenantId")
  ON DELETE RESTRICT;

ALTER TABLE "InventoryCorrectionRequest"
  ADD CONSTRAINT "svx_correction_tenant_fk"
  FOREIGN KEY ("tenantId")
  REFERENCES "Tenant"("id")
  ON DELETE RESTRICT;

ALTER TABLE "InventoryCorrectionRequest"
  ADD CONSTRAINT "svx_correction_branch_fk"
  FOREIGN KEY ("branchId")
  REFERENCES "Branch"("id")
  ON DELETE RESTRICT;

ALTER TABLE "InventoryCorrectionRequest"
  ADD CONSTRAINT "svx_correction_requester_fk"
  FOREIGN KEY ("requestedById")
  REFERENCES "User"("id")
  ON DELETE RESTRICT;

ALTER TABLE "InventoryCorrectionRequest"
  ADD CONSTRAINT "svx_correction_decider_fk"
  FOREIGN KEY ("decidedById")
  REFERENCES "User"("id")
  ON DELETE RESTRICT;

ALTER TABLE "InventoryCorrectionRequest"
  ADD CONSTRAINT "svx_correction_movement_fk"
  FOREIGN KEY ("stockAdjustmentId")
  REFERENCES "StockAdjustment"("id")
  ON DELETE RESTRICT;

CREATE INDEX "svx_correction_scope_status_idx"
ON "InventoryCorrectionRequest"
("tenantId","branchId","status","createdAt");

CREATE INDEX "svx_correction_product_idx"
ON "InventoryCorrectionRequest"
("tenantId","productId","createdAt");

CREATE UNIQUE INDEX "svx_correction_one_pending"
ON "InventoryCorrectionRequest"
(
  "tenantId",
  "productId",
  "kind",
  (CASE WHEN "kind" = 'STOCK_QUANTITY'
        THEN "branchId" ELSE '' END)
)
WHERE "status" = 'PENDING';


-- Validate tenant identity for linked actors and branch.
CREATE FUNCTION svx_validate_inventory_correction_scope()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "Branch"
    WHERE id=NEW."branchId"
      AND "tenantId"=NEW."tenantId"
  ) THEN
    RAISE EXCEPTION 'CORRECTION_BRANCH_SCOPE_MISMATCH';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM "User"
    WHERE id=NEW."requestedById"
      AND "tenantId"=NEW."tenantId"
  ) THEN
    RAISE EXCEPTION 'CORRECTION_REQUESTER_SCOPE_MISMATCH';
  END IF;

  IF NEW."decidedById" IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM "User"
      WHERE id=NEW."decidedById"
        AND "tenantId"=NEW."tenantId"
        AND role::text='OWNER'
    )
  THEN
    RAISE EXCEPTION 'CORRECTION_DECIDER_SCOPE_MISMATCH';
  END IF;

  IF NEW."stockAdjustmentId" IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM "StockAdjustment"
      WHERE id=NEW."stockAdjustmentId"
        AND "tenantId"=NEW."tenantId"
        AND "branchId"=NEW."branchId"
        AND "productId"=NEW."productId"
        AND type::text='CORRECTION'
        AND "beforeQty"=NEW."beforeValue"
        AND "afterQty"=NEW."requestedValue"
    )
  THEN
    RAISE EXCEPTION 'CORRECTION_MOVEMENT_SCOPE_MISMATCH';
  END IF;

  IF TG_OP='UPDATE' THEN
    IF OLD.status <> 'PENDING' THEN
      RAISE EXCEPTION 'CORRECTION_ALREADY_DECIDED';
    END IF;

    IF ROW(
      NEW.id,NEW."tenantId",NEW."branchId",
      NEW."productId",NEW."requestedById",
      NEW.kind,NEW."beforeValue",
      NEW."requestedValue",NEW.reason,
      NEW.explanation,NEW."createdAt"
    ) IS DISTINCT FROM ROW(
      OLD.id,OLD."tenantId",OLD."branchId",
      OLD."productId",OLD."requestedById",
      OLD.kind,OLD."beforeValue",
      OLD."requestedValue",OLD.reason,
      OLD.explanation,OLD."createdAt"
    ) THEN
      RAISE EXCEPTION 'CORRECTION_REQUEST_IMMUTABLE';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER svx_inventory_correction_scope_guard
BEFORE INSERT OR UPDATE
ON "InventoryCorrectionRequest"
FOR EACH ROW
EXECUTE FUNCTION svx_validate_inventory_correction_scope();

COMMIT;

