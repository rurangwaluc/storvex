-- STORVEX / PLATFORM 3% POLICY FOUNDATION
-- Additive only: no approvals, no seller assignments, no checkout activation.
-- Prisma Migrate runs this inside its migration transaction context.
DO $guard$
BEGIN
  IF current_database() <> 'storvex_local' THEN RAISE EXCEPTION 'STOP: LOCAL REVIEW ONLY'; END IF;
  IF to_regclass('public."MarketplacePlatformCommissionPolicy"') IS NOT NULL
    OR to_regclass('public."MarketplacePlatformCommissionApprovalAudit"') IS NOT NULL
  THEN RAISE EXCEPTION 'STOP: PLATFORM POLICY TABLES ALREADY EXIST'; END IF;
  IF to_regclass('public."MarketplaceCommissionPolicy"') IS NULL
     OR to_regclass('public.platform_users') IS NULL
  THEN RAISE EXCEPTION 'STOP: REQUIRED ORIGINAL SCHEMA MISSING'; END IF;
END $guard$;
CREATE TABLE public."MarketplacePlatformCommissionPolicy" (
 "id" text PRIMARY KEY,
 "version" integer NOT NULL UNIQUE CHECK ("version" > 0),
 "scope" text NOT NULL DEFAULT 'PLATFORM' CHECK ("scope" = 'PLATFORM'),
 "countryCode" text NOT NULL CHECK ("countryCode" = 'RW'),
 "currency" text NOT NULL CHECK ("currency" = 'RWF'),
 "commissionBase" text NOT NULL CHECK ("commissionBase" = 'ITEM_SUBTOTAL'),
 "rateBps" integer NOT NULL CHECK ("rateBps" = 300),
 "sellerBearsProviderFee" boolean NOT NULL DEFAULT true CHECK ("sellerBearsProviderFee" IS TRUE),
 "status" text NOT NULL DEFAULT 'DRAFT' CHECK ("status" IN ('DRAFT','APPROVED','CANCELLED')),
 "approvedAt" timestamp(3),
 "approvedByPlatformUserId" text REFERENCES public.platform_users(id) ON DELETE RESTRICT,
 "effectiveFrom" timestamp(3),
 "cancelledAt" timestamp(3),
 "createdAt" timestamp(3) NOT NULL DEFAULT transaction_timestamp(),
 CONSTRAINT platform_policy_approval_evidence CHECK (
   ("status"='DRAFT' AND "approvedAt" IS NULL AND "approvedByPlatformUserId" IS NULL AND "effectiveFrom" IS NULL AND "cancelledAt" IS NULL)
   OR ("status"='APPROVED' AND "approvedAt" IS NOT NULL AND "approvedByPlatformUserId" IS NOT NULL AND "effectiveFrom" IS NOT NULL AND "approvedAt" <= "effectiveFrom" AND "cancelledAt" IS NULL)
   OR ("status"='CANCELLED' AND "approvedAt" IS NOT NULL AND "approvedByPlatformUserId" IS NOT NULL AND "effectiveFrom" IS NOT NULL AND "approvedAt" <= "effectiveFrom" AND "cancelledAt" IS NOT NULL)
 )
);
CREATE TABLE public."MarketplacePlatformCommissionApprovalAudit" (
 "id" text PRIMARY KEY,
 "policyId" text NOT NULL REFERENCES public."MarketplacePlatformCommissionPolicy"("id") ON DELETE RESTRICT,
 "version" integer NOT NULL,
 "rateBps" integer NOT NULL CHECK ("rateBps"=300),
 "countryCode" text NOT NULL CHECK ("countryCode"='RW'),
 "currency" text NOT NULL CHECK ("currency"='RWF'),
 "approvedByPlatformUserId" text NOT NULL REFERENCES public.platform_users(id) ON DELETE RESTRICT,
 "approvedAt" timestamp(3) NOT NULL,
 "effectiveFrom" timestamp(3) NOT NULL,
 "createdAt" timestamp(3) NOT NULL DEFAULT transaction_timestamp(),
 UNIQUE ("policyId")
);
ALTER TABLE public."MarketplacePlatformCommissionPolicy" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplacePlatformCommissionPolicy" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplacePlatformCommissionApprovalAudit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplacePlatformCommissionApprovalAudit" FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public."MarketplacePlatformCommissionPolicy" FROM PUBLIC;
REVOKE ALL ON public."MarketplacePlatformCommissionApprovalAudit" FROM PUBLIC;

-- Audits are append-only, including for privileged application roles.
CREATE OR REPLACE FUNCTION public."marketplacePlatformPolicyAuditImmutable"()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='pg_catalog' AS $function$
BEGIN
  RAISE EXCEPTION 'STORVEX_PLATFORM_APPROVAL_AUDIT_IMMUTABLE' USING ERRCODE='42501';
END $function$;
REVOKE ALL ON FUNCTION public."marketplacePlatformPolicyAuditImmutable"() FROM PUBLIC;
CREATE TRIGGER marketplace_platform_policy_audit_no_mutation
BEFORE UPDATE OR DELETE ON public."MarketplacePlatformCommissionApprovalAudit"
FOR EACH ROW EXECUTE FUNCTION public."marketplacePlatformPolicyAuditImmutable"();
-- Policies and audits receive no application grants, no rows and no RLS policies.
-- A subsequent *separately reviewed* protected approval migration must establish
-- owner-only access; it must not relax these controls for ordinary checkout.
