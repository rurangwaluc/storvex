-- STORVEX M2 review candidate: derived from the provided isolated DB schema.
-- For review / isolated clone ROLLBACK rehearsal ONLY. DO NOT APPLY TO storvex_local.
-- Preserves historic 5% allocation behavior; new 3% fee already belongs to initial journal.
-- Security-definer function owners remain unchanged with CREATE OR REPLACE on existing functions.

CREATE OR REPLACE FUNCTION public."marketplaceWeb05ClassifyOrderEvidence"(p_tenant text, p_order text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $_$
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
  v_provider_fee numeric := 0;
  v_receivable numeric;
  v_rate integer;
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

  v_rate := v_intent."commissionRateBps";
  IF v_intent.currency <> 'RWF' OR v_intent."countryCode" <> 'RW'
     OR v_intent.status NOT IN ('PROCESSING','POSTED')
     OR v_intent."commissionPolicyId" IS NULL
     OR v_intent."commissionBaseAmount" IS NULL
     OR v_rate IS NULL OR v_rate NOT IN (300,500)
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
    AND p."rateBps"=v_rate AND p."commissionBase"='ITEM_SUBTOTAL'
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
  THEN RETURN jsonb_build_object('eligible',false,'reason','LEDGER_SOURCE'); END IF;

  v_gross:=v_intent.amount;
  v_fee:=floor((v_intent."commissionBaseAmount"::numeric * v_rate + 5000)/10000);
  IF v_rate=300 THEN
    -- The 3% payment journal already deducts the authenticated provider fee.
    -- Never guess a missing or malformed provider fee or infer it from gross.
    IF v_event."sourceSnapshot"::jsonb - 'feePolicyId' - 'feeBearer'
       - 'providerFeeAmount' - 'providerSettlementAmount' - 'providerTransactionId'
       IS DISTINCT FROM v_tx."commissionSnapshot"::jsonb
       OR v_event."sourceSnapshot"::jsonb->>'feeBearer' <> 'SELLER'
       OR v_event."sourceSnapshot"::jsonb->>'providerTransactionId' IS DISTINCT FROM v_tx."providerTransactionId"
       OR coalesce(v_event."sourceSnapshot"::jsonb->>'providerFeeAmount','') !~ '^(0|[1-9][0-9]*)$'
       OR coalesce(v_event."sourceSnapshot"::jsonb->>'providerSettlementAmount','') !~ '^(0|[1-9][0-9]*)$'
       OR length(v_event."sourceSnapshot"::jsonb->>'providerFeeAmount')>19
       OR length(v_event."sourceSnapshot"::jsonb->>'providerSettlementAmount')>19
    THEN RETURN jsonb_build_object('eligible',false,'reason','FEE_EVIDENCE'); END IF;
    v_provider_fee := (v_event."sourceSnapshot"::jsonb->>'providerFeeAmount')::numeric;
    v_receivable := (v_event."sourceSnapshot"::jsonb->>'providerSettlementAmount')::numeric;
    IF v_provider_fee>v_gross-v_fee OR v_receivable<>v_gross-v_provider_fee
       OR v_receivable<0
    THEN RETURN jsonb_build_object('eligible',false,'reason','FEE_SETTLEMENT_MISMATCH'); END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public."MarketplaceWeb05SellerFeePolicy" p
      WHERE p.id=v_event."sourceSnapshot"::jsonb->>'feePolicyId'
        AND p."tenantId"=p_tenant AND p."commissionPolicyId"=v_intent."commissionPolicyId"
        AND p."feeBearer"='SELLER' AND p."commissionRateBps"=300
        AND p."approvalStatus"='APPROVED' AND p."approvedAt" IS NOT NULL
    ) THEN RETURN jsonb_build_object('eligible',false,'reason','FEE_POLICY'); END IF;
  ELSE
    -- Preserve the historical 5% journal contract unchanged.
    IF v_event."sourceSnapshot"::jsonb IS DISTINCT FROM v_tx."commissionSnapshot"::jsonb
    THEN RETURN jsonb_build_object('eligible',false,'reason','LEDGER_SOURCE'); END IF;
    v_receivable:=v_gross;
  END IF;
  v_payable:=v_receivable-v_fee;
  IF v_payable<0 THEN RETURN jsonb_build_object('eligible',false,'reason','NEGATIVE_SELLER'); END IF;
  SELECT count(*),
    count(DISTINCT e."accountCode"),
    coalesce(sum(e.amount) FILTER(WHERE e.side='DEBIT'),0),
    coalesce(sum(e.amount) FILTER(WHERE e.side='CREDIT'),0),
    count(*) FILTER(WHERE NOT (
      (e."accountCode"='PROCESSOR_RECEIVABLE' AND e.side='DEBIT' AND e.amount=v_receivable)
      OR (e."accountCode"='SELLER_PAYABLE_PENDING' AND e.side='CREDIT' AND e.amount=v_payable AND v_payable>0)
      OR (e."accountCode"='PLATFORM_COMMISSION_PENDING' AND e.side='CREDIT' AND e.amount=v_fee AND v_fee>0)))
    INTO v_ledger_count,v_distinct_accounts,v_debits,v_credits,v_mismatch_count
  FROM public."MarketplaceLedgerEntry" e
  WHERE e."tenantId"=p_tenant AND e."eventId"=v_event.id;
  IF v_ledger_count <> (1+(v_fee>0)::integer+(v_payable>0)::integer)
     OR v_distinct_accounts <> v_ledger_count
     OR v_mismatch_count <> 0 OR v_debits <> v_receivable OR v_credits <> v_receivable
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
    'commissionRateBps',v_rate,
    'gross',v_gross::bigint::text,
    'commission',v_fee::bigint::text,
    'sellerBeforeProviderFees',(v_gross-v_fee)::bigint::text,
    'sellerPayableAfterProviderFees',v_payable::bigint::text,
    'providerFeeAmount',v_provider_fee::bigint::text,
    'refundVerified',false,'settlementVerified',false,
    'providerFeesReconciled',false,'authoritativeEvidenceVerified',false
  );
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$_$;


CREATE OR REPLACE FUNCTION public."marketplaceWeb05PostPrivateAdjustment"(p_kind text, p_tenant text, p_record text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $_$
DECLARE tx record; intent record; payment record; cust record; source_row record;
 fee record; settled record; event_id text; event_ref text; current_count integer;
 gross bigint; commission bigint; seller bigint; journal_amount bigint;
 debit_amount bigint; credit_amount bigint; payment_lines integer;
 prior_amount numeric; posted_count integer; fee_amount bigint; seller_pending bigint;
 effective_rate integer; provider_fee bigint := 0; expected_receivable bigint;
BEGIN
 IF p_kind NOT IN ('REFUND','FEE','SETTLEMENT')
 OR p_tenant IS NULL OR p_tenant !~ '^[A-Za-z0-9_-]{1,100}$'
 OR p_record IS NULL OR p_record !~ '^[A-Za-z0-9_-]{1,100}$'
 THEN RAISE EXCEPTION 'WEB05_INVALID_ADJUSTMENT' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('web05:adjust:'||p_tenant||':'||p_record,0));
 IF p_kind='REFUND' THEN
  SELECT r.* INTO source_row FROM public."MarketplaceRefund" r
   WHERE r.id=p_record AND r."tenantId"=p_tenant FOR UPDATE;
  IF NOT FOUND OR source_row.status<>'SUCCEEDED' OR source_row."completedAt" IS NULL
  THEN RAISE EXCEPTION 'WEB05_REFUND_NOT_VERIFIED'; END IF;
  SELECT c.* INTO cust FROM public."MarketplaceWeb05RefundCustody" c
   WHERE c."tenantId"=p_tenant AND c."refundId"=p_record
   AND c."transactionId"=source_row."transactionId" AND c.amount=source_row.amount
   AND c."providerRefundId"=source_row."providerRefundId"
   AND c."providerStatus"='SUCCEEDED' AND c."verificationMethod"='PROVIDER_REQUERY'
   AND c."releaseAuthorized"=false AND c."payloadSha256" ~ '^[0-9a-f]{64}$';
  IF NOT FOUND THEN RAISE EXCEPTION 'WEB05_REFUND_CUSTODY_REQUIRED'; END IF;
  IF EXISTS(SELECT 1 FROM public."MarketplaceWeb05RefundReversalLink"
    WHERE "tenantId"=p_tenant AND "refundCustodyId"=cust.id)
  THEN RAISE EXCEPTION 'WEB05_ADJUSTMENT_ALREADY_POSTED'; END IF;
  IF EXISTS(SELECT 1 FROM public."MarketplaceWeb05SettlementJournalLink" l
    JOIN public."MarketplaceSettlementItem" si ON si."settlementId"=l."settlementId"
     AND si."tenantId"=l."tenantId"
    WHERE l."tenantId"=p_tenant AND si."transactionId"=source_row."transactionId")
  THEN RAISE EXCEPTION 'WEB05_REFUND_AFTER_SETTLEMENT_REVIEW_REQUIRED'; END IF;
  SELECT t.* INTO tx FROM public."MarketplaceVerifiedTransaction" t
   WHERE t.id=source_row."transactionId" AND t."tenantId"=p_tenant;
 ELSIF p_kind='FEE' THEN
  SELECT c.* INTO cust FROM public."MarketplaceWeb05ProviderFeeCustody" c
    WHERE c.id=p_record AND c."tenantId"=p_tenant AND c."verificationMethod"='PROVIDER_REQUERY'
    AND c."releaseAuthorized"=false AND c."payloadSha256" ~ '^[0-9a-f]{64}$';
  IF NOT FOUND THEN RAISE EXCEPTION 'WEB05_FEE_CUSTODY_REQUIRED'; END IF;
  IF EXISTS(SELECT 1 FROM public."MarketplaceWeb05ProviderFeeJournalLink"
    WHERE "tenantId"=p_tenant AND "feeCustodyId"=cust.id)
  THEN RAISE EXCEPTION 'WEB05_ADJUSTMENT_ALREADY_POSTED'; END IF;
  SELECT t.* INTO tx FROM public."MarketplaceVerifiedTransaction" t
   WHERE t.id=cust."transactionId" AND t."tenantId"=p_tenant;
 ELSE
  SELECT s.* INTO source_row FROM public."MarketplaceSettlement" s
   WHERE s.id=p_record AND s."tenantId"=p_tenant FOR UPDATE;
  IF NOT FOUND OR source_row.status<>'COMPLETED' THEN RAISE EXCEPTION 'WEB05_UNVERIFIED_SETTLEMENT'; END IF;
  IF EXISTS(SELECT 1 FROM public."MarketplaceWeb05SettlementJournalLink"
   WHERE "tenantId"=p_tenant AND "settlementId"=p_record)
  THEN RAISE EXCEPTION 'WEB05_ADJUSTMENT_ALREADY_POSTED'; END IF;
  SELECT c.* INTO cust FROM public."MarketplaceWeb05TransferCustody" c
   WHERE c."tenantId"=p_tenant AND c."settlementId"=p_record
   AND c."providerTransferId"=source_row."providerTransferId"
   AND c.currency=source_row.currency AND c.amount=source_row.amount
   AND c."providerStatus"='COMPLETED' AND c."verificationMethod"='PROVIDER_REQUERY'
   AND c."releaseAuthorized"=false AND c."payloadSha256" ~ '^[0-9a-f]{64}$';
  IF NOT FOUND THEN RAISE EXCEPTION 'WEB05_TRANSFER_CUSTODY_REQUIRED'; END IF;
  SELECT count(*) INTO current_count FROM public."MarketplaceSettlementItem"
   WHERE "tenantId"=p_tenant AND "settlementId"=p_record;
  -- Multi-transaction settlement requires a separate safe allocation design.
  IF current_count<>1 THEN RAISE EXCEPTION 'WEB05_SINGLE_ITEM_SETTLEMENT_ONLY'; END IF;
  SELECT t.* INTO tx FROM public."MarketplaceVerifiedTransaction" t
   JOIN public."MarketplaceSettlementItem" si ON si."transactionId"=t.id
    AND si."tenantId"=t."tenantId"
   WHERE si."settlementId"=p_record AND si."tenantId"=p_tenant;
 END IF;
 IF tx.id IS NULL OR tx.provider<>'FLUTTERWAVE' OR tx.currency<>'RWF'
 THEN RAISE EXCEPTION 'WEB05_PAYMENT_BASELINE_MISSING'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('web05:tx:'||p_tenant||':'||tx.id,0));
 SELECT i.* INTO intent FROM public."MarketplacePaymentIntent" i
  WHERE i.id=tx."intentId" AND i."tenantId"=p_tenant;
 effective_rate:=intent."commissionRateBps";
 IF NOT FOUND OR effective_rate IS NULL OR effective_rate NOT IN (300,500) OR intent."commissionBaseKind"<>'ITEM_SUBTOTAL'
 OR intent."commissionApprovedAt" IS NULL OR intent."commissionPolicyId" IS NULL
 OR intent."commissionBaseAmount" IS NULL OR intent."commissionBaseAmount"<0
 OR intent."commissionBaseAmount">tx.amount OR intent.currency<>'RWF'
 THEN RAISE EXCEPTION 'WEB05_APPROVED_POLICY_REQUIRED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public."MarketplaceCommissionPolicy" p
  WHERE p.id=intent."commissionPolicyId" AND p."tenantId"=p_tenant
  AND p."rateBps"=effective_rate AND p."commissionBase"='ITEM_SUBTOTAL'
  AND p.currency='RWF' AND p."countryCode"='RW'
  AND p.status='APPROVED' AND p."approvedAt" IS NOT NULL
  AND p."approvedByPlatformUserId" IS NOT NULL
  AND p."approvedAt"=intent."commissionApprovedAt"
  AND p."approvedAt"<=tx."verifiedAt"
  AND p."effectiveFrom"<=tx."verifiedAt" AND p."cancelledAt" IS NULL)
 OR tx."commissionSnapshot"::jsonb IS DISTINCT FROM jsonb_build_object(
  'policyId',intent."commissionPolicyId",'baseAmount',intent."commissionBaseAmount"::text,
  'rateBps',intent."commissionRateBps",'baseKind',intent."commissionBaseKind",
  'approvedAt',to_char(intent."commissionApprovedAt",'YYYY-MM-DD"T"HH24:MI:SS.MS'))
 THEN RAISE EXCEPTION 'WEB05_POLICY_PROVENANCE_REQUIRED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public."MarketplaceWeb05PaymentReceiptCustody" c
  WHERE c."tenantId"=p_tenant AND c."transactionId"=tx.id
  AND c."providerTransactionId"=tx."providerTransactionId"
  AND c."verificationMethod"='PROVIDER_REQUERY' AND c."releaseAuthorized"=false
  AND c.amount=tx.amount AND c.currency=tx.currency
  AND c."payloadSha256" ~ '^[0-9a-f]{64}$')
 THEN RAISE EXCEPTION 'WEB05_PAYMENT_CUSTODY_REQUIRED'; END IF;
 commission:=floor((intent."commissionBaseAmount"::numeric*effective_rate+5000)/10000)::bigint;
 gross:=tx.amount; seller:=gross-commission;
 expected_receivable:=gross;
 SELECT e.* INTO payment FROM public."MarketplaceLedgerEvent" e
  WHERE e."tenantId"=p_tenant AND e."verifiedTransactionId"=tx.id AND e.status='POSTED'
   AND e."eventType"='PLATFORM_PAYMENT_ALLOCATION' AND e.currency='RWF';
 IF NOT FOUND THEN RAISE EXCEPTION 'WEB05_POSTED_PAYMENT_REQUIRED'; END IF;
 IF effective_rate=300 THEN
   IF payment."sourceSnapshot"::jsonb - 'feePolicyId' - 'feeBearer'
      - 'providerFeeAmount' - 'providerSettlementAmount' - 'providerTransactionId'
      IS DISTINCT FROM tx."commissionSnapshot"::jsonb
      OR payment."sourceSnapshot"::jsonb->>'feeBearer' <> 'SELLER'
      OR payment."sourceSnapshot"::jsonb->>'providerTransactionId' IS DISTINCT FROM tx."providerTransactionId"
      OR coalesce(payment."sourceSnapshot"::jsonb->>'providerFeeAmount','') !~ '^(0|[1-9][0-9]*)$'
      OR coalesce(payment."sourceSnapshot"::jsonb->>'providerSettlementAmount','') !~ '^(0|[1-9][0-9]*)$'
      OR length(payment."sourceSnapshot"::jsonb->>'providerFeeAmount')>19
      OR length(payment."sourceSnapshot"::jsonb->>'providerSettlementAmount')>19
   THEN RAISE EXCEPTION 'WEB05_PAYMENT_FEE_EVIDENCE_REQUIRED'; END IF;
   provider_fee:=(payment."sourceSnapshot"::jsonb->>'providerFeeAmount')::bigint;
   expected_receivable:=(payment."sourceSnapshot"::jsonb->>'providerSettlementAmount')::bigint;
   IF provider_fee>seller OR expected_receivable<>gross-provider_fee
   THEN RAISE EXCEPTION 'WEB05_PAYMENT_FEE_SETTLEMENT_MISMATCH'; END IF;
   seller:=seller-provider_fee;
   IF NOT EXISTS (
      SELECT 1 FROM public."MarketplaceWeb05SellerFeePolicy" p
      WHERE p.id=payment."sourceSnapshot"::jsonb->>'feePolicyId'
       AND p."tenantId"=p_tenant AND p."commissionPolicyId"=intent."commissionPolicyId"
       AND p."feeBearer"='SELLER' AND p."commissionRateBps"=300
       AND p."approvalStatus"='APPROVED' AND p."approvedAt" IS NOT NULL
   ) THEN RAISE EXCEPTION 'WEB05_PAYMENT_FEE_POLICY_REQUIRED'; END IF;
 END IF;
 SELECT count(*),coalesce(sum(amount) FILTER(WHERE side='DEBIT'),0),
 coalesce(sum(amount) FILTER(WHERE side='CREDIT'),0) INTO payment_lines,debit_amount,credit_amount
 FROM public."MarketplaceLedgerEntry" WHERE "tenantId"=p_tenant AND "eventId"=payment.id;
 IF payment_lines NOT IN (2,3) OR debit_amount<>expected_receivable OR credit_amount<>expected_receivable
 OR NOT EXISTS(SELECT 1 FROM public."MarketplaceLedgerEntry" WHERE "tenantId"=p_tenant
    AND "eventId"=payment.id AND "accountCode"='SELLER_PAYABLE_PENDING'
    AND side='CREDIT' AND amount=seller)
 THEN RAISE EXCEPTION 'WEB05_PAYMENT_LEDGER_MISMATCH'; END IF;
 IF p_kind IN ('FEE','SETTLEMENT') AND EXISTS (
 SELECT 1 FROM public."MarketplaceWeb05SettlementJournalLink" l
 JOIN public."MarketplaceSettlementItem" si ON si."settlementId"=l."settlementId"
 AND si."tenantId"=l."tenantId"
 WHERE l."tenantId"=p_tenant AND si."transactionId"=tx.id)
 THEN RAISE EXCEPTION 'WEB05_ALREADY_SETTLED_TRANSACTION'; END IF;
 IF p_kind='SETTLEMENT' AND EXISTS (
 SELECT 1 FROM public."MarketplaceRefund" r WHERE r."tenantId"=p_tenant AND r."transactionId"=tx.id)
 THEN RAISE EXCEPTION 'WEB05_REFUND_EXPOSURE_REVIEW_REQUIRED'; END IF;
 IF EXISTS(SELECT 1 FROM public."MarketplaceWeb05RefundReversalLink" l
   JOIN public."MarketplaceWeb05RefundCustody" c ON c.id=l."refundCustodyId" AND c."tenantId"=l."tenantId"
   WHERE l."tenantId"=p_tenant AND c."transactionId"=tx.id)
 THEN RAISE EXCEPTION 'WEB05_PREVIOUS_REFUND_REVIEW_REQUIRED'; END IF;
 SELECT c.* INTO fee FROM public."MarketplaceWeb05ProviderFeeCustody" c
 WHERE c."tenantId"=p_tenant AND c."transactionId"=tx.id;
 IF effective_rate=300 AND p_kind='FEE' THEN
   -- The verified provider fee was ALREADY deducted in the original journal.
   -- A second fee journal would overcharge the seller.
   IF fee.id IS NULL OR fee.id<>cust.id OR fee."feeBearer"<>'SELLER'
      OR fee."feeAmount" IS DISTINCT FROM provider_fee
      OR fee."providerTransactionId" IS DISTINCT FROM tx."providerTransactionId"
   THEN RAISE EXCEPTION 'WEB05_FEE_CUSTODY_PAYMENT_MISMATCH'; END IF;
   RETURN 'FEE_ALREADY_ACCOUNTED_IN_PAYMENT';
 END IF;
 IF p_kind='REFUND' THEN
  IF effective_rate=300 AND provider_fee<>0 THEN
    -- No unapproved fee recovery during refunds.
    RAISE EXCEPTION 'WEB05_3PCT_REFUND_FEE_RECOVERY_REVIEW_REQUIRED';
  END IF;
  IF source_row.amount<>gross OR seller<=0 OR commission<=0 OR fee.id IS NULL OR fee."feeAmount"<>0
  THEN RAISE EXCEPTION 'WEB05_REFUND_EXPOSURE_UNRECONCILED'; END IF;
  journal_amount:=gross;event_ref:='web05_refund_'||p_record;
 ELSIF p_kind='FEE' THEN
  IF fee.id IS NULL OR fee.id<>cust.id OR fee."feeAmount"<0 OR fee."feeAmount">seller
  OR fee."feeBearer"<>'SELLER' THEN RAISE EXCEPTION 'WEB05_FEE_NOT_SUPPORTED'; END IF;
  -- Zero-fee is proven by custody, but no journal is fabricated.
  IF fee."feeAmount"=0 THEN RETURN 'VERIFIED_ZERO_FEE_NO_JOURNAL'; END IF;
  journal_amount:=fee."feeAmount";event_ref:='web05_fee_'||p_record;
 ELSE
  IF fee.id IS NULL THEN RAISE EXCEPTION 'WEB05_FEE_CUSTODY_REQUIRED'; END IF;
  IF effective_rate=300 AND (fee."feeAmount" IS DISTINCT FROM provider_fee
      OR fee."feeBearer" <> 'SELLER'
      OR fee."providerTransactionId" IS DISTINCT FROM tx."providerTransactionId")
  THEN RAISE EXCEPTION 'WEB05_FEE_CUSTODY_PAYMENT_MISMATCH'; END IF;
  IF effective_rate=500 AND fee."feeAmount">0 AND NOT EXISTS(SELECT 1 FROM public."MarketplaceWeb05ProviderFeeJournalLink" l
    WHERE l."tenantId"=p_tenant AND l."feeCustodyId"=fee.id)
  THEN RAISE EXCEPTION 'WEB05_FEE_LEDGER_REQUIRED'; END IF;
  IF source_row.amount<>(CASE WHEN effective_rate=300 THEN seller ELSE seller-fee."feeAmount" END) OR
   NOT EXISTS (SELECT 1 FROM public."MarketplaceSettlementItem" si
    WHERE si."tenantId"=p_tenant AND si."settlementId"=p_record
    AND si."transactionId"=tx.id AND si.amount=source_row.amount)
  THEN RAISE EXCEPTION 'WEB05_SETTLEMENT_AMOUNT_MISMATCH'; END IF;
  journal_amount:=source_row.amount; event_ref:='web05_settlement_'||p_record;
 END IF;
 IF journal_amount<=0 THEN RAISE EXCEPTION 'WEB05_EMPTY_JOURNAL'; END IF;
 event_id:='w05_'||p_kind||'_'||p_record;
 INSERT INTO public."MarketplaceLedgerEvent"("id","tenantId","requestId","eventReference",
  "eventType","countryCode","currency","sourceSnapshot","status","postedAt")
 VALUES(event_id,p_tenant,payment."requestId",event_ref,'WEB05_'||p_kind||'_ADJUSTMENT',
  'RW','RWF',jsonb_build_object('transactionId',tx.id,'custodyId',cust.id,'amount',journal_amount::text,
   'policyId',intent."commissionPolicyId",'rateBps',effective_rate,'financialReleaseAuthorized',false),
  'DRAFT',NULL);
 IF p_kind='REFUND' THEN
  INSERT INTO public."MarketplaceLedgerEntry"("id","eventId","tenantId","accountCode","side","amount") VALUES
  (event_id||'_seller',event_id,p_tenant,'SELLER_PAYABLE_PENDING','DEBIT',seller),
  (event_id||'_commission',event_id,p_tenant,'PLATFORM_COMMISSION_PENDING','DEBIT',commission),
  (event_id||'_receivable',event_id,p_tenant,'PROCESSOR_RECEIVABLE','CREDIT',gross);
 ELSE
  INSERT INTO public."MarketplaceLedgerEntry"("id","eventId","tenantId","accountCode","side","amount") VALUES
  (event_id||'_seller',event_id,p_tenant,'SELLER_PAYABLE_PENDING','DEBIT',journal_amount),
  (event_id||'_receivable',event_id,p_tenant,'PROCESSOR_RECEIVABLE','CREDIT',journal_amount);
 END IF;
 SELECT count(*),coalesce(sum(amount) FILTER(WHERE side='DEBIT'),0),
 coalesce(sum(amount) FILTER(WHERE side='CREDIT'),0) INTO current_count,debit_amount,credit_amount
 FROM public."MarketplaceLedgerEntry" WHERE "tenantId"=p_tenant AND "eventId"=event_id;
 IF current_count NOT IN (2,3) OR debit_amount<>credit_amount OR debit_amount<>journal_amount
 THEN RAISE EXCEPTION 'WEB05_UNBALANCED_ADJUSTMENT'; END IF;
 UPDATE public."MarketplaceLedgerEvent" SET status='POSTED',"postedAt"=transaction_timestamp()
 WHERE id=event_id AND "tenantId"=p_tenant AND status='DRAFT';
 IF NOT FOUND THEN RAISE EXCEPTION 'WEB05_POSTING_TRANSITION_FAILED'; END IF;
 IF p_kind='REFUND' THEN
  INSERT INTO public."MarketplaceWeb05RefundReversalLink"("id","tenantId","refundCustodyId","ledgerEventId")
  VALUES('w05_r_'||p_record,p_tenant,cust.id,event_id);
 ELSIF p_kind='FEE' THEN
  INSERT INTO public."MarketplaceWeb05ProviderFeeJournalLink"("id","tenantId","feeCustodyId","ledgerEventId")
  VALUES('w05_f_'||p_record,p_tenant,cust.id,event_id);
 ELSE
  INSERT INTO public."MarketplaceWeb05SettlementJournalLink"("id","tenantId","settlementId","transferCustodyId","ledgerEventId")
  VALUES('w05_s_'||p_record,p_tenant,p_record,cust.id,event_id);
 END IF;
 RETURN event_id;
END $_$;

