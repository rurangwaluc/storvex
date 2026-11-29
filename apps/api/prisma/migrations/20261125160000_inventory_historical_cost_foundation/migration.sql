BEGIN;

ALTER TABLE "BranchInventory" ADD COLUMN "inventoryCostBalance" numeric(30,6);

ALTER TABLE "StockAdjustment" ADD COLUMN "unitCostSnapshot" numeric(24,6),
  ADD COLUMN "costValueBefore" numeric(30,6),
  ADD COLUMN "costValueDelta" numeric(30,6),
  ADD COLUMN "costValueAfter" numeric(30,6),
  ADD COLUMN "costEvidenceSource" text;

ALTER TABLE "SaleItem" ADD COLUMN "unitCostSnapshot" numeric(24,6),
  ADD COLUMN "costValueSnapshot" numeric(30,6),
  ADD COLUMN "costEvidenceSource" text;

ALTER TABLE "SaleRefundItem" ADD COLUMN "recoveredCostValue" numeric(30,6),
  ADD COLUMN "returnCondition" text,
  ADD COLUMN "costEvidenceSource" text;

ALTER TABLE "BranchInventory" ADD CONSTRAINT "svx_inventory_cost_balance_valid" CHECK ("inventoryCostBalance" IS NULL OR ("inventoryCostBalance" >= 0 AND "inventoryCostBalance" < 'Infinity'::numeric));

ALTER TABLE "StockAdjustment" ADD CONSTRAINT "svx_adjustment_cost_snapshot_valid" CHECK (
  ("unitCostSnapshot" IS NULL AND "costValueBefore" IS NULL AND "costValueDelta" IS NULL AND "costValueAfter" IS NULL AND "costEvidenceSource" IS NULL)
  OR ("costValueBefore" IS NOT NULL AND "costValueDelta" IS NOT NULL AND "costValueAfter" IS NOT NULL AND "costEvidenceSource" IS NOT NULL AND btrim("costEvidenceSource") <> ''
    AND "costValueBefore" >= 0 AND "costValueBefore" < 'Infinity'::numeric AND "costValueAfter" >= 0 AND "costValueAfter" < 'Infinity'::numeric
    AND "costValueAfter" = "costValueBefore" + "costValueDelta"
    AND ("unitCostSnapshot" IS NULL OR ("unitCostSnapshot" >= 0 AND "unitCostSnapshot" < 'Infinity'::numeric))
    AND ("delta"::bigint = "afterQty"::bigint - "beforeQty"::bigint)
    AND ("beforeQty" <> 0 OR "costValueBefore" = 0) AND ("afterQty" <> 0 OR "costValueAfter" = 0)
    AND (("delta" > 0 AND "costValueDelta" >= 0) OR ("delta" < 0 AND "costValueDelta" <= 0) OR ("delta" = 0 AND "costValueDelta" = 0)))
);

ALTER TABLE "SaleItem" ADD CONSTRAINT "svx_sale_cost_snapshot_valid" CHECK (
  ("unitCostSnapshot" IS NULL AND "costValueSnapshot" IS NULL AND "costEvidenceSource" IS NULL)
  OR ("unitCostSnapshot" IS NOT NULL AND "costValueSnapshot" IS NOT NULL AND "costEvidenceSource" IS NOT NULL AND btrim("costEvidenceSource") <> ''
    AND "unitCostSnapshot" >= 0 AND "unitCostSnapshot" < 'Infinity'::numeric AND "costValueSnapshot" >= 0 AND "costValueSnapshot" < 'Infinity'::numeric)
);

ALTER TABLE "SaleRefundItem" ADD CONSTRAINT "svx_refund_cost_snapshot_valid" CHECK (
  ("recoveredCostValue" IS NULL AND "costEvidenceSource" IS NULL)
  OR ("recoveredCostValue" IS NOT NULL AND "returnCondition" IS NOT NULL AND btrim("returnCondition") <> '' AND "costEvidenceSource" IS NOT NULL AND btrim("costEvidenceSource") <> '' AND "recoveredCostValue" >= 0 AND "recoveredCostValue" < 'Infinity'::numeric)
);

COMMIT;
