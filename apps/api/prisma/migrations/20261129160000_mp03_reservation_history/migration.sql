
BEGIN;

LOCK TABLE public."MarketplaceRequestReservation"
IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM public."MarketplaceRequestReservation"
        WHERE "releasedAt" IS NULL
          AND "completedAt" IS NULL
        GROUP BY "requestItemId", "branchId"
        HAVING COUNT(*) > 1
    ) THEN
        RAISE EXCEPTION
            'Duplicate active reservations detected';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public."MarketplaceRequestReservation"
        WHERE "quantity" <= 0
    ) THEN
        RAISE EXCEPTION
            'Invalid reservation quantity detected';
    END IF;
END $$;

CREATE UNIQUE INDEX
    "MPReservation_active_item_branch_key"
ON public."MarketplaceRequestReservation"
    ("requestItemId", "branchId")
WHERE "releasedAt" IS NULL
  AND "completedAt" IS NULL;

DROP INDEX
    public."MarketplaceRequestReservation_requestItemId_branchId_key";

CREATE INDEX
    "MarketplaceRequestReservation_requestItemId_branchId_idx"
ON public."MarketplaceRequestReservation"
    ("requestItemId", "branchId");

COMMIT;
