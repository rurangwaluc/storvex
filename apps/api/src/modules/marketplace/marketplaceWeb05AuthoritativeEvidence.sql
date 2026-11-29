-- STORVEX WEB-05 / restricted evidence classification, NOT financial release.
-- Exact financial attribution is intentionally withheld until verified refund,
-- reconciliation, provider-fee, and settlement contracts have been approved.
-- This helper lives under a NOLOGIN function owner; it has no grants to runtime.
-- It may be invoked only by the independently authorised financial reader.
CREATE OR REPLACE FUNCTION public."marketplaceWeb05ClassifyOrderEvidence"(
  p_tenant text, p_order text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $evidence$
DECLARE
  v_payment_count bigint;
  v_posted_count bigint;
  v_refund_count bigint;
  v_settlement_count bigint;
  v_receipt_count bigint;
  v_mismatch_count bigint;
  v_distinct_accounts bigint;
  v_ledger_count bigint;
  v_policy_count bigint;
  v_debits numeric;
  v_credits numeric;
  v_gross numeric;
  v_fee numeric;
  v_payable numeric;
  v_rate_bps integer;
  v_intent record;
  v_tx record;
  v_event record;
BEGIN
  IF p_tenant IS NULL OR p_tenant !~ '^[A-Za-z0-9_-]{1,128}$'
     OR p_order IS NULL OR p_order !~ '^[A-Za-z0-9_-]{1,128}$'
  THEN RETURN NULL; END IF;

  -- Multiple payments (including attempted retries) cannot be simplified
  -- into one seller balance without a complete allocation reconciliation.
  SELECT count(*) INTO v_payment_count
  FROM public."MarketplacePaymentIntent" i
  WHERE i."tenantId"=p_tenant AND i."requestId"=p_order;
  IF v_payment_count <> 1 THEN RETURN jsonb_build_object('eligible',false,'reason','PAYMENT_COUNT'); END IF;

  SELECT * INTO v_intent
  FROM public."MarketplacePaymentIntent" i
  WHERE i."tenantId"=p_tenant AND i."requestId"=p_order;
  SELECT count(*) INTO v_posted_count
  FROM public."MarketplaceVerifiedTransaction" v
  WHERE v."tenantId"=p_tenant AND v."intentId"=v_intent.id;
  IF v_posted_count <> 1 THEN RETURN jsonb_build_object('eligible',false,'reason','VERIFIED_COUNT'); END IF;
  SELECT * INTO v_tx FROM public."MarketplaceVerifiedTransaction" v
  WHERE v."tenantId"=p_tenant AND v."intentId"=v_intent.id;

  v_rate_bps:=v_intent."commissionRateBps";
  IF v_intent.currency <> 'RWF' OR v_intent."countryCode" <> 'RW'
     OR v_intent.status NOT IN ('PROCESSING','POSTED')
     OR v_intent."commissionPolicyId" IS NULL
     OR v_intent."commissionBaseAmount" IS NULL
     OR v_rate_bps NOT IN (300,500)
     OR v_intent."commissionBaseKind" IS DISTINCT FROM 'ITEM_SUBTOTAL'
     OR v_intent."commissionApprovedAt" IS NULL
     OR v_intent.amount <= 0 OR v_intent."commissionBaseAmount" < 0
     OR v_intent."commissionBaseAmount" > v_intent.amount
     OR v_tx.provider <> 'FLUTTERWAVE' OR v_tx."verifiedAt" IS NULL
     OR v_tx.amount IS DISTINCT FROM v_intent.amount
     OR v_tx.currency IS DISTINCT FROM v_intent.currency
  THEN RETURN jsonb_build_object('eligible',false,'reason','INTENT_MISMATCH'); END IF;

  SELECT count(*) INTO v_policy_count FROM public."MarketplaceCommissionPolicy" p
  WHERE p.id=v_intent."commissionPolicyId" AND p."tenantId"=p_tenant
    AND p."rateBps"=v_rate_bps AND p."commissionBase"='ITEM_SUBTOTAL'
    AND p.currency='RWF' AND p."countryCode"='RW'
    AND p.status='APPROVED' AND p."approvedAt" IS NOT NULL
    AND p."approvedByPlatformUserId" IS NOT NULL
    AND p."effectiveFrom" <= v_tx."verifiedAt"
    AND p."approvedAt" <= v_tx."verifiedAt"
    AND p."cancelledAt" IS NULL;
  IF v_policy_count <> 1 OR v_intent."commissionApprovedAt" IS DISTINCT FROM
    (SELECT p."approvedAt" FROM public."MarketplaceCommissionPolicy" p
     WHERE p.id=v_intent."commissionPolicyId" AND p."tenantId"=p_tenant)
  THEN RETURN jsonb_build_object('eligible',false,'reason','POLICY_NOT_APPROVED'); END IF;

  IF v_tx."commissionSnapshot"::jsonb IS DISTINCT FROM jsonb_build_object(
    'policyId',v_intent."commissionPolicyId",
    'baseAmount',v_intent."commissionBaseAmount"::text,
    'rateBps',v_intent."commissionRateBps",
    'baseKind',v_intent."commissionBaseKind",
    'approvedAt',to_char(v_intent."commissionApprovedAt",'YYYY-MM-DD"T"HH24:MI:SS.MS'))
  THEN RETURN jsonb_build_object('eligible',false,'reason','POLICY_SNAPSHOT'); END IF;

  SELECT count(*) INTO v_receipt_count
  FROM public."MarketplaceWeb05PaymentReceiptCustody" c
  WHERE c."tenantId"=p_tenant AND c."transactionId"=v_tx.id
    AND c.provider='FLUTTERWAVE'
    AND c."providerTransactionId"=v_tx."providerTransactionId"
    AND c.currency='RWF' AND c.amount=v_tx.amount
    AND c."verificationMethod"='PROVIDER_REQUERY'
    AND c."verifiedAt" IS NOT NULL
    AND c."payloadSha256" ~ '^[0-9a-f]{64}$'
    AND c."releaseAuthorized"=false;
  IF v_receipt_count <> 1 THEN RETURN jsonb_build_object('eligible',false,'reason','CUSTODY'); END IF;

  SELECT count(*) INTO v_ledger_count FROM public."MarketplaceLedgerEvent" e
  WHERE e."tenantId"=p_tenant AND e."requestId"=p_order;
  IF v_ledger_count <> 1 THEN RETURN jsonb_build_object('eligible',false,'reason','LEDGER_COUNT'); END IF;
  SELECT * INTO v_event FROM public."MarketplaceLedgerEvent" e
  WHERE e."tenantId"=p_tenant AND e."requestId"=p_order;
  IF v_event."verifiedTransactionId" IS DISTINCT FROM v_tx.id
     OR v_event.status <> 'POSTED' OR v_event."postedAt" IS NULL
     OR v_event.currency <> 'RWF' OR v_event."countryCode" <> 'RW'
     OR v_event."eventType" <> 'PLATFORM_PAYMENT_ALLOCATION'
     OR v_event."sourceSnapshot"::jsonb IS DISTINCT FROM v_tx."commissionSnapshot"::jsonb
  THEN RETURN jsonb_build_object('eligible',false,'reason','LEDGER_SOURCE'); END IF;

  v_gross:=v_intent.amount;
  v_fee:=floor((v_intent."commissionBaseAmount"::numeric * v_rate_bps + 5000)/10000);
  v_payable:=v_gross-v_fee;
  SELECT count(*),
    count(DISTINCT e."accountCode"),
    coalesce(sum(e.amount) FILTER(WHERE e.side='DEBIT'),0),
    coalesce(sum(e.amount) FILTER(WHERE e.side='CREDIT'),0),
    count(*) FILTER(WHERE NOT (
      (e."accountCode"='PROCESSOR_RECEIVABLE' AND e.side='DEBIT' AND e.amount=v_gross)
      OR (e."accountCode"='SELLER_PAYABLE_PENDING' AND e.side='CREDIT' AND e.amount=v_payable AND v_payable>0)
      OR (e."accountCode"='PLATFORM_COMMISSION_PENDING' AND e.side='CREDIT' AND e.amount=v_fee AND v_fee>0)))
    INTO v_ledger_count,v_distinct_accounts,v_debits,v_credits,v_mismatch_count
  FROM public."MarketplaceLedgerEntry" e
  WHERE e."tenantId"=p_tenant AND e."eventId"=v_event.id;
  IF v_ledger_count <> (1+(v_fee>0)::integer+(v_payable>0)::integer)
     OR v_distinct_accounts <> v_ledger_count
     OR v_mismatch_count <> 0 OR v_debits <> v_gross OR v_credits <> v_gross
  THEN RETURN jsonb_build_object('eligible',false,'reason','LEDGER_NOT_BALANCED'); END IF;

  SELECT count(*) INTO v_refund_count FROM public."MarketplaceRefund" r
  WHERE r."tenantId"=p_tenant AND r."transactionId"=v_tx.id;
  SELECT count(*) INTO v_settlement_count FROM public."MarketplaceSettlementItem" si
  WHERE si."tenantId"=p_tenant AND si."transactionId"=v_tx.id;
  IF v_refund_count>0 OR v_settlement_count>0 THEN
    -- Refund and settlement allocations need their own verified ledger chains.
    RETURN jsonb_build_object('eligible',false,'reason','ADJUSTMENT_REQUIRES_RECONCILIATION');
  END IF;
  -- No payout or transfer is attested: this is only an internal payment
  -- evidence classification. Provider fees are not yet reconciled.
  RETURN jsonb_build_object(
    'eligible',true,'classification','VERIFIED_POSTED_UNSETTLED',
    'currency','RWF','tenantId',p_tenant,'requestId',p_order,
    'commissionRateBps',v_rate_bps,
    'gross',v_gross::bigint::text,
    'commission',v_fee::bigint::text,
    'sellerBeforeProviderFees',v_payable::bigint::text,
    'refundVerified',false,'settlementVerified',false,
    'providerFeesReconciled',false,'authoritativeEvidenceVerified',false
  );
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$evidence$;
ALTER FUNCTION public."marketplaceWeb05ClassifyOrderEvidence"(text,text)
  OWNER TO storvex_web05_function_owner;
REVOKE ALL ON FUNCTION public."marketplaceWeb05ClassifyOrderEvidence"(text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public."marketplaceWeb05ClassifyOrderEvidence"(text,text) FROM storvex_web05_runtime;
