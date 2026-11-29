-- STORVEX / M2
-- Seller-borne Flutterwave fee policy — 3% commission.
--
-- Existing historical 5% records remain intact.
-- New seller-fee policies must reference an approved
-- 3% ITEM_SUBTOTAL commission policy.
--
-- No approvals, payments, settlements or payouts.

BEGIN;

SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='45s';

DO $preflight$
DECLARE
  tbl text;
  matches integer;
BEGIN
  IF to_regprocedure(
    'public."marketplaceWeb05SellerFeePolicyScope"()'
  ) IS NULL THEN
    RAISE EXCEPTION 'SVX_M2_SELLER_FEE_SCOPE_MISSING';
  END IF;

  FOREACH tbl IN ARRAY ARRAY[
    'MarketplaceWeb05SellerFeePolicy',
    'MarketplaceWeb05SellerFeePolicyAudit'
  ]
  LOOP
    SELECT count(*) INTO matches
    FROM pg_constraint
    WHERE conrelid=format('public.%I',tbl)::regclass
      AND contype='c'
      AND pg_get_constraintdef(oid) LIKE '%commissionRateBps%'
      AND pg_get_constraintdef(oid) LIKE '%500%';

    IF matches<>1 THEN
      RAISE EXCEPTION
        'SVX_M2_UNEXPECTED_FEE_CONSTRAINT: %',tbl;
    END IF;
  END LOOP;
END
$preflight$;

-- Allow existing 5% historical rows to remain valid.
-- The INSERT trigger below admits new 3% rows only.

DO $constraints$
DECLARE
  tbl text;
  constraint_name text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'MarketplaceWeb05SellerFeePolicy',
    'MarketplaceWeb05SellerFeePolicyAudit'
  ]
  LOOP
    SELECT conname INTO STRICT constraint_name
    FROM pg_constraint
    WHERE conrelid=format('public.%I',tbl)::regclass
      AND contype='c'
      AND pg_get_constraintdef(oid) LIKE '%commissionRateBps%'
      AND pg_get_constraintdef(oid) LIKE '%500%';

    EXECUTE format(
      'ALTER TABLE public.%I DROP CONSTRAINT %I',
      tbl,constraint_name
    );

    EXECUTE format(
      'ALTER TABLE public.%I ADD CONSTRAINT %I
       CHECK ("commissionRateBps" IN (300,500))',
      tbl,constraint_name
    );
  END LOOP;
END
$constraints$;

CREATE OR REPLACE FUNCTION
  public."marketplaceWeb05SellerFeePolicyScope"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path=pg_catalog,pg_temp
AS $scope$
BEGIN
  IF NEW."commissionRateBps" IS DISTINCT FROM 300
     OR NEW."provider" IS DISTINCT FROM 'FLUTTERWAVE'
     OR NEW."feeBearer" IS DISTINCT FROM 'SELLER'
     OR NEW."feeMeasurement"
        IS DISTINCT FROM 'VERIFIED_PROVIDER_ACTUAL'
     OR NOT EXISTS (
       SELECT 1
       FROM public."MarketplaceCommissionPolicy" p
       WHERE p.id=NEW."commissionPolicyId"
         AND p."tenantId"=NEW."tenantId"
         AND p.status='APPROVED'
         AND p."rateBps"=300
         AND p."countryCode"='RW'
         AND p.currency='RWF'
         AND p."commissionBase"='ITEM_SUBTOTAL'
         AND p."approvedAt" IS NOT NULL
         AND p."cancelledAt" IS NULL
     )
  THEN
    RAISE EXCEPTION
      'SVX_3PCT_SELLER_FEE_SCOPE_REQUIRED'
      USING ERRCODE='23514';
  END IF;

  RETURN NEW;
END
$scope$;

DO $verify$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid=
      'public."MarketplaceWeb05SellerFeePolicy"'::regclass
      AND tgname='web05_seller_fee_scope'
      AND tgenabled='O'
  ) THEN
    RAISE EXCEPTION 'SVX_M2_FEE_SCOPE_TRIGGER_MISSING';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public."MarketplaceWeb05SellerFeePolicy"
    WHERE "commissionRateBps" NOT IN (300,500)
  ) THEN
    RAISE EXCEPTION 'SVX_M2_INVALID_HISTORICAL_FEE_RATE';
  END IF;
END
$verify$;

COMMIT;
