-- STORVEX WEB-05 local-only, offline adjustment journal posting authority.
-- Requires independent authenticated provider custody, already present in database.
-- NO EXECUTE GRANTS. No provider calls, checkout, transfers, payouts, or owner financial release.
DO $pre$
DECLARE t text;
BEGIN
 IF current_database()<>'storvex_local' THEN RAISE EXCEPTION 'WEB05_LOCAL_ONLY'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='storvex_marketplace_ledger_owner' AND NOT rolcanlogin AND NOT rolbypassrls AND NOT rolsuper) THEN
  RAISE EXCEPTION 'WEB05_RESTRICTED_LEDGER_OWNER_REQUIRED'; END IF;
 FOREACH t IN ARRAY ARRAY['MarketplaceWeb05RefundCustody','MarketplaceWeb05ProviderFeeCustody',
  'MarketplaceWeb05RefundReversalLink','MarketplaceWeb05ProviderFeeJournalLink',
  'MarketplaceWeb05SettlementJournalLink','MarketplaceWeb05TransferCustody','MarketplaceLedgerEvent','MarketplaceLedgerEntry'] LOOP
  IF to_regclass(format('public.%I',t)) IS NULL THEN RAISE EXCEPTION 'WEB05_MISSING_TABLE: %',t; END IF;
 END LOOP;
 FOREACH t IN ARRAY ARRAY['MarketplaceWeb05RefundCustody','MarketplaceWeb05ProviderFeeCustody',
  'MarketplaceWeb05RefundReversalLink','MarketplaceWeb05ProviderFeeJournalLink','MarketplaceWeb05SettlementJournalLink'] LOOP
  IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='public' AND c.relname=t AND c.relrowsecurity AND c.relforcerowsecurity)
  THEN RAISE EXCEPTION 'WEB05_RLS_REQUIRED: %',t; END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename=t)
  THEN RAISE EXCEPTION 'WEB05_UNEXPECTED_POLICY: %',t; END IF;
 END LOOP;
 IF to_regprocedure('public."marketplaceWeb05PostPrivateAdjustment"(text,text,text)') IS NOT NULL
 THEN RAISE EXCEPTION 'WEB05_ALREADY_INSTALLED'; END IF;
 IF EXISTS (SELECT 1 FROM public."_prisma_migrations" WHERE migration_name='20261109220000_web05_private_adjustment_posters')
 THEN RAISE EXCEPTION 'WEB05_ALREADY_MIGRATED'; END IF;
END $pre$;

-- Tables have FORCE RLS. Only the pre-existing NOLOGIN ledger function-owner
-- may read custody and insert links. There is intentionally no login/EXECUTE path.
GRANT SELECT ON public."MarketplaceWeb05RefundCustody",public."MarketplaceWeb05ProviderFeeCustody",
 public."MarketplaceWeb05TransferCustody",public."MarketplaceRefund",public."MarketplaceSettlement",
 public."MarketplaceSettlementItem",public."MarketplaceCommissionPolicy" TO storvex_marketplace_ledger_owner;
GRANT SELECT,INSERT ON public."MarketplaceWeb05RefundReversalLink",public."MarketplaceWeb05ProviderFeeJournalLink",
 public."MarketplaceWeb05SettlementJournalLink" TO storvex_marketplace_ledger_owner;
CREATE POLICY web05_adjust_refund_read ON public."MarketplaceWeb05RefundCustody" FOR SELECT
 TO storvex_marketplace_ledger_owner USING (true);
CREATE POLICY web05_adjust_fee_read ON public."MarketplaceWeb05ProviderFeeCustody" FOR SELECT
 TO storvex_marketplace_ledger_owner USING (true);
CREATE POLICY web05_adjust_refund_link_read ON public."MarketplaceWeb05RefundReversalLink" FOR SELECT
 TO storvex_marketplace_ledger_owner USING (true);
CREATE POLICY web05_adjust_refund_link_write ON public."MarketplaceWeb05RefundReversalLink" FOR INSERT
 TO storvex_marketplace_ledger_owner WITH CHECK (true);
CREATE POLICY web05_adjust_fee_link_read ON public."MarketplaceWeb05ProviderFeeJournalLink" FOR SELECT
 TO storvex_marketplace_ledger_owner USING (true);
CREATE POLICY web05_adjust_fee_link_write ON public."MarketplaceWeb05ProviderFeeJournalLink" FOR INSERT
 TO storvex_marketplace_ledger_owner WITH CHECK (true);
CREATE POLICY web05_adjust_settlement_link_read ON public."MarketplaceWeb05SettlementJournalLink" FOR SELECT
 TO storvex_marketplace_ledger_owner USING (true);
CREATE POLICY web05_adjust_settlement_link_write ON public."MarketplaceWeb05SettlementJournalLink" FOR INSERT
 TO storvex_marketplace_ledger_owner WITH CHECK (true);

-- The transfer custody original RLS is not changed. This migration fails
-- closed for settlement if original owner cannot read provider custody.
CREATE FUNCTION public."marketplaceWeb05PostPrivateAdjustment"(
 p_kind text, p_tenant text, p_record text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,pg_temp AS $post$
DECLARE tx record; intent record; payment record; cust record; source_row record;
 fee record; settled record; event_id text; event_ref text; current_count integer;
 gross bigint; commission bigint; seller bigint; journal_amount bigint;
 debit_amount bigint; credit_amount bigint; payment_lines integer;
 prior_amount numeric; posted_count integer; fee_amount bigint; seller_pending bigint;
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
 IF NOT FOUND OR intent."commissionRateBps"<>500 OR intent."commissionBaseKind"<>'ITEM_SUBTOTAL'
 OR intent."commissionApprovedAt" IS NULL OR intent."commissionPolicyId" IS NULL
 OR intent."commissionBaseAmount" IS NULL OR intent."commissionBaseAmount"<0
 OR intent."commissionBaseAmount">tx.amount OR intent.currency<>'RWF'
 THEN RAISE EXCEPTION 'WEB05_APPROVED_POLICY_REQUIRED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public."MarketplaceCommissionPolicy" p
  WHERE p.id=intent."commissionPolicyId" AND p."tenantId"=p_tenant
  AND p."rateBps"=500 AND p."commissionBase"='ITEM_SUBTOTAL'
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
 commission:=floor((intent."commissionBaseAmount"::numeric*500+5000)/10000)::bigint;
 gross:=tx.amount; seller:=gross-commission;
 SELECT e.* INTO payment FROM public."MarketplaceLedgerEvent" e
  WHERE e."tenantId"=p_tenant AND e."verifiedTransactionId"=tx.id AND e.status='POSTED'
   AND e."eventType"='PLATFORM_PAYMENT_ALLOCATION' AND e.currency='RWF';
 IF NOT FOUND THEN RAISE EXCEPTION 'WEB05_POSTED_PAYMENT_REQUIRED'; END IF;
 SELECT count(*),coalesce(sum(amount) FILTER(WHERE side='DEBIT'),0),
 coalesce(sum(amount) FILTER(WHERE side='CREDIT'),0) INTO payment_lines,debit_amount,credit_amount
 FROM public."MarketplaceLedgerEntry" WHERE "tenantId"=p_tenant AND "eventId"=payment.id;
 IF payment_lines NOT IN (2,3) OR debit_amount<>gross OR credit_amount<>gross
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
 IF p_kind='REFUND' THEN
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
  IF fee."feeAmount">0 AND NOT EXISTS(SELECT 1 FROM public."MarketplaceWeb05ProviderFeeJournalLink" l
    WHERE l."tenantId"=p_tenant AND l."feeCustodyId"=fee.id)
  THEN RAISE EXCEPTION 'WEB05_FEE_LEDGER_REQUIRED'; END IF;
  IF source_row.amount<>seller-fee."feeAmount" OR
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
   'policyId',intent."commissionPolicyId",'rateBps',500,'financialReleaseAuthorized',false),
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
END $post$;
ALTER FUNCTION public."marketplaceWeb05PostPrivateAdjustment"(text,text,text)
 OWNER TO storvex_marketplace_ledger_owner;
REVOKE ALL ON FUNCTION public."marketplaceWeb05PostPrivateAdjustment"(text,text,text) FROM PUBLIC;
-- Critical: NO GRANT EXECUTE to application, authenticated workers or BE08 executor.
DO $verify$
BEGIN
 IF EXISTS (
   SELECT 1 FROM pg_catalog.pg_proc p
   JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
   CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
   WHERE n.nspname='public' AND p.proname='marketplaceWeb05PostPrivateAdjustment'
     AND a.grantee=0 AND a.privilege_type='EXECUTE'
 ) THEN RAISE EXCEPTION 'WEB05_PUBLIC_EXECUTE_FORBIDDEN'; END IF;
 IF has_function_privilege('be08_restricted_executor','public."marketplaceWeb05PostPrivateAdjustment"(text,text,text)','EXECUTE') THEN
  RAISE EXCEPTION 'WEB05_EXECUTOR_ACCESS_FORBIDDEN'; END IF;
 RAISE NOTICE 'PASS: private atomic poster installed, but NO runtime execution permission';
END $verify$;
