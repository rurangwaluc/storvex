-- STORVEX WEB-05: read-only classification of refund / settlement gaps.
-- Never grants finance release; isolated SQL reviewer is not installed here.
-- Uses existing tables only. No money-bearing response.
CREATE OR REPLACE FUNCTION public."marketplaceWeb05ReviewAdjustmentGaps"(
  p_tenant text, p_transaction text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $web05_adjust$
DECLARE
  v_refunds bigint;
  v_settlements bigint;
  v_invalid bigint;
BEGIN
  IF p_tenant IS NULL OR p_tenant !~ '^[A-Za-z0-9_-]{1,128}$'
    OR p_transaction IS NULL OR p_transaction !~ '^[A-Za-z0-9_-]{1,128}$'
  THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM public."MarketplaceVerifiedTransaction" t
    WHERE t.id=p_transaction AND t."tenantId"=p_tenant)
  THEN RETURN NULL; END IF;
  SELECT count(*),count(*) FILTER (WHERE r.currency<>'RWF' OR r.amount<=0
      OR r.status NOT IN ('REQUESTED','PROCESSING','SUCCEEDED','FAILED','CANCELLED'))
    INTO v_refunds,v_invalid
    FROM public."MarketplaceRefund" r
    WHERE r."tenantId"=p_tenant AND r."transactionId"=p_transaction;
  IF v_invalid>0 THEN RETURN jsonb_build_object('eligible',false,'reason','REFUND_INVALID','authoritativeEvidenceVerified',false); END IF;
  IF v_refunds>0 THEN RETURN jsonb_build_object('eligible',false,'reason','REFUND_CUSTODY_AND_REVERSAL_PENDING','authoritativeEvidenceVerified',false); END IF;
  SELECT count(*) INTO v_settlements FROM public."MarketplaceSettlementItem" si
    WHERE si."tenantId"=p_tenant AND si."transactionId"=p_transaction;
  IF v_settlements>0 THEN RETURN jsonb_build_object('eligible',false,'reason','SETTLEMENT_TRANSFER_AND_ALLOCATION_PENDING','authoritativeEvidenceVerified',false); END IF;
  RETURN jsonb_build_object('eligible',false,'reason','PROVIDER_FEE_ATTESTATION_MISSING',
    'refundReconciled',true,'settlementReconciled',false,
    'providerFeesReconciled',false,'authoritativeEvidenceVerified',false);
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END;
$web05_adjust$;
-- SQL compiled only within ROLLBACK. No persistent owner/grant/migration.
REVOKE ALL ON FUNCTION public."marketplaceWeb05ReviewAdjustmentGaps"(text,text) FROM PUBLIC;
