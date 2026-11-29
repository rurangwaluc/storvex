-- STORVEX M3 / additive verified seller authority STORAGE + READER
-- STAGED ONLY. Do not run on an operating database until isolated PostgreSQL acceptance.
-- No provider verification writer is granted. This migration by itself CANNOT authorize a seller.
-- Existing seller activation flags remain false; no transfers, posting or payouts are enabled.
BEGIN;
DO $pre$
BEGIN
 IF to_regclass('public."MarketplaceSellerSubaccount"') IS NULL OR
    to_regclass('public."MarketplacePaymentAttempt"') IS NULL OR
    to_regclass('public."MarketplacePaymentIntent"') IS NULL OR
    to_regclass('public."MarketplaceCommissionPolicy"') IS NULL OR
    to_regprocedure('public."marketplaceBuyerReadSellerSubaccountReview"(text,text)') IS NULL
 THEN RAISE EXCEPTION 'M3_REQUIRED_EXISTING_CONTRACT_MISSING'; END IF;
 IF to_regclass('public."MarketplaceSellerVerifiedAuthorityEvidence"') IS NOT NULL OR
    to_regprocedure('public."marketplaceBuyerReadAuthorizedSellerSplitEvidence"(text,text)') IS NOT NULL
 THEN RAISE EXCEPTION 'M3_AUTHORITY_ALREADY_PRESENT_REVIEW_REQUIRED'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='storvex_marketplace_checkout_test' AND rolcanlogin AND NOT rolsuper AND NOT rolbypassrls)
 THEN RAISE EXCEPTION 'M3_RESTRICTED_CHECKOUT_ROLE_MISSING'; END IF;
END $pre$;

CREATE TABLE public."MarketplaceSellerVerifiedAuthorityEvidence" (
 id text PRIMARY KEY,
 "tenantId" text NOT NULL,
 "sellerSubaccountId" text NOT NULL,
 "providerSubaccountId" text NOT NULL,
 "settlementFingerprint" text NOT NULL,
 "commissionPolicyId" text NOT NULL,
 "providerEvidenceDigest" text NOT NULL,
 "providerEvidenceReference" text NOT NULL,
 "providerCheckedAt" timestamp(3) without time zone NOT NULL,
 "providerBusinessIdentityVerified" boolean NOT NULL DEFAULT false,
 "destinationVerified" boolean NOT NULL DEFAULT false,
 "sellerBearsProviderFee" boolean NOT NULL DEFAULT false,
 "feePolicyApproved" boolean NOT NULL DEFAULT false,
 "reviewOnly" boolean NOT NULL DEFAULT true,
 "status" text NOT NULL DEFAULT 'REVIEW_ONLY',
 "createdAt" timestamp(3) without time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "M3_authority_tenant_seller_fk" FOREIGN KEY ("sellerSubaccountId","tenantId")
   REFERENCES public."MarketplaceSellerSubaccount"(id,"tenantId") ON DELETE RESTRICT,
 CONSTRAINT "M3_authority_policy_fk" FOREIGN KEY ("commissionPolicyId")
   REFERENCES public."MarketplaceCommissionPolicy"(id) ON DELETE RESTRICT,
 CONSTRAINT "M3_authority_provider_id" CHECK ("providerSubaccountId" ~ '^RS_[A-Za-z0-9]{12,100}$'),
 CONSTRAINT "M3_authority_fingerprint" CHECK ("settlementFingerprint" ~ '^[a-f0-9]{64}$'),
 CONSTRAINT "M3_authority_digest" CHECK ("providerEvidenceDigest" ~ '^[a-f0-9]{64}$'),
 CONSTRAINT "M3_authority_reference" CHECK (length("providerEvidenceReference") BETWEEN 12 AND 160),
 CONSTRAINT "M3_authority_status" CHECK ("status" IN ('REVIEW_ONLY','VERIFIED')),
 CONSTRAINT "M3_authority_verified_is_not_review" CHECK (
   "status" <> 'VERIFIED' OR (NOT "reviewOnly" AND "providerBusinessIdentityVerified"
   AND "destinationVerified" AND "sellerBearsProviderFee" AND "feePolicyApproved"))
);
CREATE UNIQUE INDEX "M3_authority_evidence_reference_unique"
 ON public."MarketplaceSellerVerifiedAuthorityEvidence"("providerEvidenceReference");
CREATE UNIQUE INDEX "M3_authority_one_verified_per_seller"
 ON public."MarketplaceSellerVerifiedAuthorityEvidence"("sellerSubaccountId")
 WHERE "status"='VERIFIED';
CREATE INDEX "M3_authority_tenant_seller_idx"
 ON public."MarketplaceSellerVerifiedAuthorityEvidence"("tenantId","sellerSubaccountId");
ALTER TABLE public."MarketplaceSellerVerifiedAuthorityEvidence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceSellerVerifiedAuthorityEvidence" FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public."MarketplaceSellerVerifiedAuthorityEvidence" FROM PUBLIC;
-- No INSERT/UPDATE/DELETE/SELECT privileges are granted to checkout or app login roles.
-- No writer is installed; provider authorization remains blocked.
CREATE FUNCTION public."marketplaceM3SellerAuthorityImmutable"()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $body$
BEGIN RAISE EXCEPTION 'M3_AUTHORITY_IMMUTABLE' USING ERRCODE='42501'; END
$body$;
CREATE TRIGGER "M3_authority_no_update_delete" BEFORE UPDATE OR DELETE
 ON public."MarketplaceSellerVerifiedAuthorityEvidence" FOR EACH ROW
 EXECUTE FUNCTION public."marketplaceM3SellerAuthorityImmutable"();

CREATE FUNCTION public."marketplaceBuyerReadAuthorizedSellerSplitEvidence"(p_attempt_id text,p_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $body$
DECLARE v record; n bigint;
BEGIN
 IF p_attempt_id IS NULL OR p_attempt_id !~ '^[A-Za-z0-9_-]{12,100}$'
   OR p_reference IS NULL OR p_reference !~ '^[A-Za-z0-9_-]{12,100}$'
 THEN RAISE EXCEPTION 'M3_AUTHORITY_INVALID_INPUT' USING ERRCODE='22023'; END IF;
 SELECT a."tenantId" AS tenant_id, a."id" AS attempt_id,
   a."checkoutReference" AS reference, a."amount" AS amount,
   i."commissionPolicyId" AS policy_id, i."commissionRateBps" AS rate_bps,
   i."commissionBaseAmount" AS base_amount, i."commissionBaseKind" AS base_kind,
   s."providerSubaccountId" AS provider_sub_id,
   s."id" AS seller_id, e.id AS evidence_id
 INTO v
 FROM public."MarketplacePaymentAttempt" a
 JOIN public."MarketplacePaymentIntent" i ON i.id=a."intentId" AND i."tenantId"=a."tenantId"
 JOIN public."MarketplaceSellerSubaccount" s ON s."tenantId"=a."tenantId"
 JOIN public."MarketplaceSellerVerifiedAuthorityEvidence" e ON e."tenantId"=s."tenantId"
   AND e."sellerSubaccountId"=s.id AND e."providerSubaccountId"=s."providerSubaccountId"
   AND e."settlementFingerprint"=s."settlementFingerprint"
   AND e."commissionPolicyId"=i."commissionPolicyId"
 JOIN public."MarketplaceCommissionPolicy" p ON p.id=i."commissionPolicyId" AND p."tenantId"=a."tenantId"
 WHERE a.id=p_attempt_id AND a."checkoutReference"=p_reference
 AND a.provider='FLUTTERWAVE' AND a.currency='RWF' AND a.status='PENDING'
 AND i.status='PROCESSING' AND i."countryCode"='RW' AND i.currency='RWF'
 AND i."commissionRateBps"=300 AND i."commissionBaseKind"='ITEM_SUBTOTAL'
 AND i."commissionApprovedAt"=p."approvedAt"
 AND p.status='APPROVED' AND p."rateBps"=300 AND p."commissionBase"='ITEM_SUBTOTAL'
 AND p."countryCode"='RW' AND p.currency='RWF'
 AND p."approvedAt" IS NOT NULL AND p."approvedByPlatformUserId" IS NOT NULL
 AND p."cancelledAt" IS NULL AND p."effectiveFrom"<=CURRENT_TIMESTAMP
 AND s.provider='FLUTTERWAVE' AND s."countryCode"='RW' AND s.currency='RWF'
 AND s.status='VERIFIED' AND s."providerSubaccountId" IS NOT NULL
 AND s."settlementFingerprint" IS NOT NULL
 AND s."splitCheckoutEnabled"=false AND s."payoutEnabled"=false
 AND s."financialOperationsEnabled"=false
 AND e.status='VERIFIED' AND e."reviewOnly"=false
 AND e."providerBusinessIdentityVerified"=true AND e."destinationVerified"=true
 AND e."sellerBearsProviderFee"=true AND e."feePolicyApproved"=true
 AND e."providerCheckedAt" >= CURRENT_TIMESTAMP - INTERVAL '24 hours'
 AND EXISTS (SELECT 1 FROM public."MarketplaceRequestItem" line WHERE line."requestId"=i."requestId")
 AND NOT EXISTS (
   SELECT 1 FROM public."MarketplaceRequestItem" line
   WHERE line."requestId"=i."requestId" AND (
     SELECT COALESCE(sum(rr.quantity),0)
     FROM public."MarketplaceRequestReservation" rr
     WHERE rr."requestId"=i."requestId" AND rr."requestItemId"=line.id
       AND rr."tenantId"=a."tenantId" AND rr."productId"=line."productId"
       AND rr."releasedAt" IS NULL AND rr."completedAt" IS NULL
   ) <> line.quantity
 )
 LIMIT 1 FOR SHARE OF a,i,s,p,e;
 IF NOT FOUND THEN RAISE EXCEPTION 'M3_AUTHORITY_NOT_VERIFIED' USING ERRCODE='42501'; END IF;
 SELECT count(*) INTO n FROM public."MarketplaceSellerSubaccount" s
  WHERE s."tenantId"=v.tenant_id AND s.status IN ('PENDING_VERIFICATION','VERIFIED');
 IF n<>1 THEN RAISE EXCEPTION 'M3_AUTHORITY_AMBIGUOUS_SELLER' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object(
  'source','RESTRICTED_POSTGRES_VERIFIED_SELLER_AUTHORITY',
  'committed',true,'reviewOnly',false,'providerEvidenceVerified',true,
  'feePolicyApproved',true,'providerEvidenceId',v.evidence_id,
  'attemptId',v.attempt_id,'reference',v.reference,
  'custody',jsonb_build_object(
    'source','RESTRICTED_POSTGRES_COMMITTED_CUSTODY','reference',v.reference,
    'tenantId',v.tenant_id,'amount',v.amount::text,
    'commissionPolicyId',v.policy_id,'commissionRateBps',v.rate_bps,
    'commissionBaseKind','ITEM_SUBTOTAL','commissionBaseAmount',v.base_amount::text,
    'policyApproved',true,'policyStatus','APPROVED',
    'sellerBearsProviderFee',true,'stockReserved',true,
    'paymentVerified',false,'financialOperationsEnabled',false,
    'postingAuthorized',false,'payoutAuthorized',false,
    'provider','FLUTTERWAVE','countryCode','RW','currency','RWF',
    'collectionMode','PLATFORM_COLLECTED'),
  'sellerSubaccount',jsonb_build_object(
    'source','RESTRICTED_POSTGRES_TENANT_OWNERSHIP','tenantId',v.tenant_id,
    'provider','FLUTTERWAVE','countryCode','RW','currency','RWF',
    'status','VERIFIED','providerSubaccountId',v.provider_sub_id,
    'reviewOnly',false,'providerBusinessIdentityVerified',true,
    'settlementVerified',true,'checkoutAuthorized',true,
    'payoutEnabled',false,'financialOperationsEnabled',false));
END
$body$;
REVOKE ALL ON FUNCTION public."marketplaceBuyerReadAuthorizedSellerSplitEvidence"(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public."marketplaceBuyerReadAuthorizedSellerSplitEvidence"(text,text)
 TO storvex_marketplace_checkout_test;
REVOKE ALL ON FUNCTION public."marketplaceM3SellerAuthorityImmutable"() FROM PUBLIC;
COMMIT;
