-- STORVEX WEB-05 / seller-borne processing-fee policy foundation.
-- ADDITIVE, LOCAL-ONLY, DORMANT: no fee approval, ingestion, journal or payout activation.
-- This policy is separate from the existing 5% commission approval.
DO $preflight$
BEGIN
 IF current_database() <> 'storvex_local' THEN RAISE EXCEPTION 'WEB05_LOCAL_ONLY'; END IF;
 IF to_regclass('public."MarketplaceCommissionPolicy"') IS NULL OR
    to_regclass('public."Tenant"') IS NULL OR
    to_regclass('public."MarketplaceWeb05ProviderFeeCustody"') IS NULL
 THEN RAISE EXCEPTION 'WEB05_FEE_FOUNDATION_DEPENDENCY_MISSING'; END IF;
 IF to_regclass('public."MarketplaceWeb05SellerFeePolicy"') IS NOT NULL OR
    to_regclass('public."MarketplaceWeb05SellerFeePolicyAudit"') IS NOT NULL OR
    to_regprocedure('public."marketplaceWeb05SellerFeePolicyScope"()') IS NOT NULL OR
    to_regprocedure('public."marketplaceWeb05SellerFeePolicyImmutable"()') IS NOT NULL OR
    to_regprocedure('public."marketplaceWeb05SellerFeePolicyAuditInsert"()') IS NOT NULL
 THEN RAISE EXCEPTION 'WEB05_FEE_FOUNDATION_ALREADY_PRESENT'; END IF;
 IF to_regprocedure('public."marketplaceWeb05StagePrivateCustody"(text,text,text,text,text,text,bigint,text,text,timestamptz)') IS NULL
 THEN RAISE EXCEPTION 'WEB05_PRIVATE_CUSTODY_STAGE_MISSING'; END IF;
END $preflight$;

-- A durable approval envelope, not an authority to approve. Any future APPROVED
-- row must be inserted by a separately accepted, authorized offline policy flow.
-- Until then, no row is approved, and runtime read/write grants are absent.
CREATE TABLE public."MarketplaceWeb05SellerFeePolicy" (
 "id" text PRIMARY KEY CHECK ("id" ~ '^[A-Za-z0-9_-]{1,100}$'),
 "tenantId" text NOT NULL REFERENCES public."Tenant"("id") ON DELETE RESTRICT,
 "commissionPolicyId" text NOT NULL REFERENCES public."MarketplaceCommissionPolicy"("id") ON DELETE RESTRICT,
 "provider" text NOT NULL DEFAULT 'FLUTTERWAVE' CHECK ("provider"='FLUTTERWAVE'),
 "countryCode" text NOT NULL CHECK ("countryCode"='RW'),
 "currency" text NOT NULL CHECK ("currency"='RWF'),
 "feeBearer" text NOT NULL CHECK ("feeBearer"='SELLER'),
 "commissionRateBps" integer NOT NULL CHECK ("commissionRateBps"=500),
 "feeMeasurement" text NOT NULL CHECK ("feeMeasurement"='VERIFIED_PROVIDER_ACTUAL'),
 "approvalStatus" text NOT NULL CHECK ("approvalStatus" IN ('DRAFT','APPROVED')),
 "approvedByPlatformUserId" text NULL REFERENCES public.platform_users(id) ON DELETE RESTRICT,
 "approvedAt" timestamptz NULL,
 "createdAt" timestamptz NOT NULL DEFAULT transaction_timestamp(),
 CONSTRAINT web05_seller_fee_approval_pair CHECK (
   ("approvalStatus"='DRAFT' AND "approvedAt" IS NULL AND "approvedByPlatformUserId" IS NULL)
   OR ("approvalStatus"='APPROVED' AND "approvedAt" IS NOT NULL AND "approvedByPlatformUserId" IS NOT NULL)
 ),
 CONSTRAINT web05_seller_fee_once_per_policy UNIQUE ("tenantId","commissionPolicyId")
);

CREATE TABLE public."MarketplaceWeb05SellerFeePolicyAudit" (
 "policyId" text PRIMARY KEY REFERENCES public."MarketplaceWeb05SellerFeePolicy"("id") ON DELETE RESTRICT,
 "tenantId" text NOT NULL,
 "commissionPolicyId" text NOT NULL,
 "approvalStatus" text NOT NULL,
 "feeBearer" text NOT NULL CHECK ("feeBearer"='SELLER'),
 "commissionRateBps" integer NOT NULL CHECK ("commissionRateBps"=500),
 "approvedByPlatformUserId" text NULL,
 "approvedAt" timestamptz NULL,
 "recordedAt" timestamptz NOT NULL DEFAULT transaction_timestamp()
);

-- Validate linked commission belongs to the SAME tenant; a one-column FK
-- alone would not prevent cross-tenant fee-policy references.
CREATE FUNCTION public."marketplaceWeb05SellerFeePolicyScope"() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $scope$
BEGIN
 IF NOT EXISTS (
   SELECT 1 FROM public."MarketplaceCommissionPolicy" p
   WHERE p.id=NEW."commissionPolicyId" AND p."tenantId"=NEW."tenantId"
     AND p.status='APPROVED' AND p."rateBps"=500
     AND p."countryCode"='RW' AND p.currency='RWF'
     AND p."commissionBase"='ITEM_SUBTOTAL'
     AND p."approvedAt" IS NOT NULL AND p."cancelledAt" IS NULL
 ) THEN RAISE EXCEPTION 'WEB05_SELLER_FEE_COMMISSION_SCOPE_INVALID' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $scope$;

CREATE FUNCTION public."marketplaceWeb05SellerFeePolicyImmutable"() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $block$
BEGIN
 RAISE EXCEPTION 'WEB05_SELLER_FEE_POLICY_IMMUTABLE' USING ERRCODE='23514';
END $block$;

CREATE FUNCTION public."marketplaceWeb05SellerFeePolicyAuditInsert"() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $audit$
BEGIN
 -- Both records are inserted in the same transaction; no implicit approval.
 INSERT INTO public."MarketplaceWeb05SellerFeePolicyAudit"
 ("policyId","tenantId","commissionPolicyId","approvalStatus","feeBearer",
  "commissionRateBps","approvedByPlatformUserId","approvedAt")
 VALUES (NEW."id",NEW."tenantId",NEW."commissionPolicyId",NEW."approvalStatus",
  NEW."feeBearer",NEW."commissionRateBps",NEW."approvedByPlatformUserId",NEW."approvedAt");
 RETURN NEW;
END $audit$;

CREATE TRIGGER web05_seller_fee_scope BEFORE INSERT
 ON public."MarketplaceWeb05SellerFeePolicy" FOR EACH ROW
 EXECUTE FUNCTION public."marketplaceWeb05SellerFeePolicyScope"();
CREATE TRIGGER web05_seller_fee_policy_immutable BEFORE UPDATE OR DELETE
 ON public."MarketplaceWeb05SellerFeePolicy" FOR EACH ROW
 EXECUTE FUNCTION public."marketplaceWeb05SellerFeePolicyImmutable"();
CREATE TRIGGER web05_seller_fee_audit_immutable BEFORE UPDATE OR DELETE
 ON public."MarketplaceWeb05SellerFeePolicyAudit" FOR EACH ROW
 EXECUTE FUNCTION public."marketplaceWeb05SellerFeePolicyImmutable"();
CREATE TRIGGER web05_seller_fee_audit_insert AFTER INSERT
 ON public."MarketplaceWeb05SellerFeePolicy" FOR EACH ROW
 EXECUTE FUNCTION public."marketplaceWeb05SellerFeePolicyAuditInsert"();

ALTER TABLE public."MarketplaceWeb05SellerFeePolicy" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceWeb05SellerFeePolicy" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceWeb05SellerFeePolicyAudit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceWeb05SellerFeePolicyAudit" FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public."MarketplaceWeb05SellerFeePolicy" FROM PUBLIC;
REVOKE ALL ON public."MarketplaceWeb05SellerFeePolicyAudit" FROM PUBLIC;
REVOKE ALL ON FUNCTION public."marketplaceWeb05SellerFeePolicyScope"() FROM PUBLIC;
REVOKE ALL ON FUNCTION public."marketplaceWeb05SellerFeePolicyImmutable"() FROM PUBLIC;
REVOKE ALL ON FUNCTION public."marketplaceWeb05SellerFeePolicyAuditInsert"() FROM PUBLIC;

-- No RLS policies, no GRANTs to application, worker or finance roles.
-- No seed or approved record. Provider/release code remains disabled.
DO $assertions$
BEGIN
 IF EXISTS (SELECT 1 FROM public."MarketplaceWeb05SellerFeePolicy") OR
    EXISTS (SELECT 1 FROM public."MarketplaceWeb05SellerFeePolicyAudit")
 THEN RAISE EXCEPTION 'WEB05_FEE_FOUNDATION_NOT_DORMANT'; END IF;
 IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND
   tablename IN ('MarketplaceWeb05SellerFeePolicy','MarketplaceWeb05SellerFeePolicyAudit'))
 THEN RAISE EXCEPTION 'WEB05_FEE_FOUNDATION_EXPOSED'; END IF;
 RAISE NOTICE 'PASS: seller-borne fee policy foundation installed DORMANT; no role grants or approvals';
END $assertions$;
