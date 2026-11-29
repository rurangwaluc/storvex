BEGIN;

ALTER TABLE "InterStoreDeal"
  ADD COLUMN "custodyCostSnapshot" numeric(30,6),
  ADD COLUMN "custodyReturnedCost" numeric(30,6),
  ADD COLUMN "custodySoldCost" numeric(30,6),
  ADD COLUMN "costEvidenceSource" text;

ALTER TABLE "InterStoreDeal"
  ADD CONSTRAINT "svx_interstore_custody_cost_valid"
  CHECK (
    (
      "custodyCostSnapshot" IS NULL
      AND "custodyReturnedCost" IS NULL
      AND "custodySoldCost" IS NULL
      AND "costEvidenceSource" IS NULL
    )
    OR
    (
      "custodyCostSnapshot" IS NOT NULL
      AND "custodyReturnedCost" IS NOT NULL
      AND "custodySoldCost" IS NOT NULL
      AND "costEvidenceSource" IS NOT NULL
      AND btrim("costEvidenceSource") <> ''
      AND "custodyCostSnapshot" >= 0
      AND "custodyCostSnapshot" < 'Infinity'::numeric
      AND "custodyReturnedCost" >= 0
      AND "custodySoldCost" >= 0
      AND "custodyReturnedCost" + "custodySoldCost"
          <= "custodyCostSnapshot"
      AND "quantity" > 0
      AND "returnedQuantity" >= 0
      AND "soldQuantity" >= 0
      AND "returnedQuantity"::bigint + "soldQuantity"::bigint
          <= "quantity"::bigint
      AND (
        "returnedQuantity" <> 0
        OR "custodyReturnedCost" = 0
      )
      AND (
        "soldQuantity" <> 0
        OR "custodySoldCost" = 0
      )
      AND (
        "returnedQuantity"::bigint + "soldQuantity"::bigint
          <> "quantity"::bigint
        OR "custodyReturnedCost" + "custodySoldCost"
          = "custodyCostSnapshot"
      )
    )
  );

COMMIT;
