-- M3 / restricted provider observation, REVIEW ONLY. Does not authorize checkout.
-- Requires prior 20261114183000 seller evidence authority migration.
BEGIN;
DO $pre$
BEGIN
 IF to_regclass('public."MarketplaceSellerVerifiedAuthorityEvidence"') IS NULL OR
    to_regprocedure('public."marketplaceBuyerReadSellerSubaccountReview"(text,text)') IS NULL
 THEN RAISE EXCEPTION 'M3_OBSERVATION_REQUIRES_AUTHORITY_MIGRATION'; END IF;
 IF to_regprocedure('public."marketplaceM3CommitSellerProviderObservation"(text,text,text,text)') IS NOT NULL
 THEN RAISE EXCEPTION 'M3_OBSERVATION_ALREADY_PRESENT'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='storvex_marketplace_seller_draft_owner' AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcanlogin)
 THEN RAISE EXCEPTION 'M3_OBSERVER_OWNER_ROLE_MISSING'; END IF;
END $pre$;
CREATE FUNCTION public."marketplaceM3CommitSellerProviderObservation"(
 p_attempt text,p_reference text,p_digest text,p_provider_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $body$
DECLARE v record; v_id text; n bigint;
BEGIN
 IF p_attempt IS NULL OR p_attempt !~ '^[A-Za-z0-9_-]{12,100}$' OR
    p_reference IS NULL OR p_reference !~ '^[A-Za-z0-9_-]{12,100}$' OR
    p_digest IS NULL OR p_digest !~ '^[a-f0-9]{64}$' OR
    p_provider_reference IS NULL OR p_provider_reference !~ '^flw_test_review_[a-f0-9]{40}$'
 THEN RAISE EXCEPTION 'M3_OBSERVATION_BAD_INPUT' USING ERRCODE='22023'; END IF;
 -- Independently derive tenant and seller from the committed attempt. Never accept caller tenant.
 SELECT a."tenantId" AS tenant_id, s.id AS seller_id,
    s."providerSubaccountId" AS provider_id,
    s."settlementFingerprint" AS fingerprint,
    i."commissionPolicyId" AS policy_id
 INTO v FROM public."MarketplacePaymentAttempt" a
 JOIN public."MarketplacePaymentIntent" i ON i.id=a."intentId" AND i."tenantId"=a."tenantId"
 JOIN public."MarketplaceSellerSubaccount" s ON s."tenantId"=a."tenantId"
 JOIN public."MarketplaceCommissionPolicy" p ON p.id=i."commissionPolicyId" AND p."tenantId"=a."tenantId"
 WHERE a.id=p_attempt AND a."checkoutReference"=p_reference
 AND a.provider='FLUTTERWAVE' AND a.currency='RWF' AND a.status='PENDING'
 AND i.status='PROCESSING' AND i.currency='RWF' AND i."countryCode"='RW'
 AND i."commissionRateBps"=300 AND i."commissionBaseKind"='ITEM_SUBTOTAL'
 AND p.status='APPROVED' AND p."rateBps"=300 AND p."commissionBase"='ITEM_SUBTOTAL'
 AND p."countryCode"='RW' AND p.currency='RWF'
 AND p."approvedAt" IS NOT NULL AND p."approvedByPlatformUserId" IS NOT NULL
 AND p."cancelledAt" IS NULL AND p."effectiveFrom"<=CURRENT_TIMESTAMP
 AND s.provider='FLUTTERWAVE' AND s."countryCode"='RW' AND s.currency='RWF'
 AND s.status IN ('PENDING_VERIFICATION','VERIFIED')
 AND s."providerSubaccountId" ~ '^RS_[A-Za-z0-9]{12,100}$'
 AND s."settlementFingerprint" ~ '^[a-f0-9]{64}$'
 AND s."splitCheckoutEnabled"=false AND s."payoutEnabled"=false AND s."financialOperationsEnabled"=false
 LIMIT 1 FOR SHARE OF a,i,s,p;
 IF NOT FOUND THEN RAISE EXCEPTION 'M3_OBSERVATION_NO_OWNERSHIP' USING ERRCODE='42501'; END IF;
 SELECT count(*) INTO n FROM public."MarketplaceSellerSubaccount" s
 WHERE s."tenantId"=v.tenant_id AND s.status IN ('PENDING_VERIFICATION','VERIFIED');
 IF n<>1 THEN RAISE EXCEPTION 'M3_OBSERVATION_AMBIGUOUS_SELLER' USING ERRCODE='42501'; END IF;
 v_id='m3_review_' || md5(p_attempt || ':' || p_reference || ':' || p_digest);
 -- Idempotency restricted to exact evidence identity; immutable trigger handles UPDATE/DELETE.
 INSERT INTO public."MarketplaceSellerVerifiedAuthorityEvidence"(
 id,"tenantId","sellerSubaccountId","providerSubaccountId","settlementFingerprint",
 "commissionPolicyId","providerEvidenceDigest","providerEvidenceReference","providerCheckedAt",
 "providerBusinessIdentityVerified","destinationVerified","sellerBearsProviderFee",
 "feePolicyApproved","reviewOnly",status)
 VALUES (v_id,v.tenant_id,v.seller_id,v.provider_id,v.fingerprint,
 v.policy_id,p_digest,p_provider_reference,CURRENT_TIMESTAMP,
 false,false,false,false,true,'REVIEW_ONLY')
 ON CONFLICT (id) DO NOTHING;
 IF NOT EXISTS (SELECT 1 FROM public."MarketplaceSellerVerifiedAuthorityEvidence" e
 WHERE e.id=v_id AND e."tenantId"=v.tenant_id AND e."sellerSubaccountId"=v.seller_id
 AND e."providerEvidenceDigest"=p_digest AND e."providerEvidenceReference"=p_provider_reference
 AND e.status='REVIEW_ONLY' AND e."reviewOnly"=true)
 THEN RAISE EXCEPTION 'M3_OBSERVATION_CONFLICT' USING ERRCODE='23505'; END IF;
 RETURN jsonb_build_object('tenantId',v.tenant_id,'status','REVIEW_ONLY',
 'reviewOnly',true,'checkoutAuthorized',false,'paymentVerified',false,
 'providerBusinessIdentityVerified',false,'feePolicyApproved',false,'payoutAuthorized',false);
END $body$;
REVOKE ALL ON FUNCTION public."marketplaceM3CommitSellerProviderObservation"(text,text,text,text) FROM PUBLIC;
-- Dedicated existing NOLOGIN role: operators must separately authorize an executor;
-- checkout login is never granted this writer.
GRANT EXECUTE ON FUNCTION public."marketplaceM3CommitSellerProviderObservation"(text,text,text,text)
 TO storvex_marketplace_seller_draft_owner;
COMMIT;
