-- BE-09 / restricted chargeback loss posting, development only.
-- Requires authenticated, append-only provider custody and a held CHARGEBACK case.
-- DOES NOT issue a refund, transfer, or release a settlement hold.
-- Do not install in production as an ad hoc SQL script.
GRANT SELECT ON public."MarketplaceBE09ProviderOutcomeEvidence"
TO storvex_marketplace_ledger_owner;
CREATE POLICY "BE09_custody_owner_read"
ON public."MarketplaceBE09ProviderOutcomeEvidence"
FOR SELECT TO storvex_marketplace_ledger_owner USING (true);
GRANT SELECT ON public."MarketplaceRefund",public."MarketplaceBE09FinancialCase",public."MarketplaceBE09SettlementHold"
TO storvex_marketplace_ledger_owner;

CREATE FUNCTION public."marketplaceBE09PostVerifiedChargebackLoss"(
 p_tenant text,p_evidence text
) RETURNS TABLE(disposition text,ledger_event_id text,reversed_amount bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp
AS $fn$
DECLARE e record;v record;orig record;old_event record;
 gross bigint;commission numeric; seller numeric; fee_part numeric;
 journal text; balance_debit numeric; balance_credit numeric;
BEGIN
 IF p_tenant IS NULL OR p_tenant !~ '^[A-Za-z0-9_-]{1,100}$'
    OR p_evidence IS NULL OR p_evidence !~ '^[A-Za-z0-9_-]{1,100}$'
 THEN RAISE EXCEPTION 'BE09_CHARGEBACK_INVALID_INPUT' USING ERRCODE='22023'; END IF;
 SELECT * INTO e FROM public."MarketplaceBE09ProviderOutcomeEvidence"
  WHERE "id"=p_evidence AND "tenantId"=p_tenant AND "kind"='CHARGEBACK' AND "outcome"='lost';
 IF NOT FOUND OR e."provider"<>'FLUTTERWAVE' OR e."currency"<>'RWF' OR e."amount"<=0
    OR e."payloadSha256" !~ '^[0-9a-f]{64}$'
 THEN RAISE EXCEPTION 'BE09_VERIFIED_CHARGEBACK_LOSS_REQUIRED' USING ERRCODE='42501'; END IF;
 SELECT * INTO v FROM public."MarketplaceVerifiedTransaction"
  WHERE "id"=e."transactionId" AND "tenantId"=p_tenant FOR UPDATE;
 IF NOT FOUND OR v."provider"<>'FLUTTERWAVE' OR v."currency"<>'RWF'
    OR v."providerTransactionId"<>e."providerTransactionId" OR e."amount">v."amount"
 THEN RAISE EXCEPTION 'BE09_CHARGEBACK_ORIGINAL_MISMATCH' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS (
  SELECT 1 FROM public."MarketplaceBE09FinancialCase" c
  JOIN public."MarketplaceBE09SettlementHold" h
   ON h."caseId"=c."id" AND h."tenantId"=c."tenantId"
  WHERE c."tenantId"=p_tenant AND c."transactionId"=v."id"
   AND c."caseType"='CHARGEBACK' AND c."amount"=e."amount"
 ) THEN RAISE EXCEPTION 'BE09_CHARGEBACK_HOLD_REQUIRED' USING ERRCODE='42501'; END IF;
 SELECT * INTO orig FROM public."MarketplaceLedgerEvent"
  WHERE "tenantId"=p_tenant AND "verifiedTransactionId"=v."id"
   AND "eventType"='PLATFORM_PAYMENT_ALLOCATION' AND "status"='POSTED';
 IF NOT FOUND THEN RAISE EXCEPTION 'BE09_CHARGEBACK_POSTED_ORIGINAL_REQUIRED' USING ERRCODE='42501'; END IF;
 journal:='be09_cb_'||e."id";
 SELECT * INTO old_event FROM public."MarketplaceLedgerEvent"
  WHERE "tenantId"=p_tenant AND "eventReference"='chargeback_'||e."id";
 IF FOUND THEN
   IF old_event."id"<>journal OR old_event."eventType"<>'VERIFIED_CHARGEBACK_LOSS'
    OR old_event."status"<>'POSTED' OR old_event."sourceSnapshot"->>'evidenceId'<>e."id"
    OR old_event."sourceSnapshot"->>'amount'<>e."amount"::text
   THEN RAISE EXCEPTION 'BE09_CHARGEBACK_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505'; END IF;
   SELECT COALESCE(SUM("amount") FILTER(WHERE "side"='DEBIT'),0),
          COALESCE(SUM("amount") FILTER(WHERE "side"='CREDIT'),0)
   INTO balance_debit,balance_credit FROM public."MarketplaceLedgerEntry"
   WHERE "tenantId"=p_tenant AND "eventId"=journal;
   IF balance_debit<>e."amount" OR balance_credit<>e."amount"
   THEN RAISE EXCEPTION 'BE09_CHARGEBACK_DUPLICATE_UNBALANCED'; END IF;
   RETURN QUERY SELECT 'DUPLICATE'::text,journal,e."amount"; RETURN;
 END IF;
 -- Conservative exclusion: mixed refunds, multiple chargebacks and all seller settlements
 -- require manual reconciliation, never double-reverse an available balance.
 IF EXISTS(SELECT 1 FROM public."MarketplaceLedgerEvent" x WHERE x."tenantId"=p_tenant
    AND x."status"='POSTED' AND x."sourceSnapshot"->>'originalTransactionId'=v."id"
    AND x."eventType" IN ('VERIFIED_REFUND_REVERSAL','VERIFIED_CHARGEBACK_LOSS'))
  OR EXISTS(SELECT 1 FROM public."MarketplaceSettlementItem" i
    WHERE i."tenantId"=p_tenant AND i."transactionId"=v."id")
  OR EXISTS(SELECT 1 FROM public."MarketplaceRefund" r WHERE r."tenantId"=p_tenant
    AND r."transactionId"=v."id" AND r."status" IN ('PROCESSING','SUCCEEDED'))
 THEN RAISE EXCEPTION 'BE09_CHARGEBACK_MANUAL_RECONCILIATION_REQUIRED' USING ERRCODE='42501'; END IF;
 SELECT COALESCE(SUM("amount") FILTER(WHERE "side"='CREDIT' AND "accountCode"='PLATFORM_COMMISSION_PENDING'),0),
        COALESCE(SUM("amount") FILTER(WHERE "side"='CREDIT' AND "accountCode"='SELLER_PAYABLE_PENDING'),0)
 INTO commission,seller FROM public."MarketplaceLedgerEntry"
 WHERE "tenantId"=p_tenant AND "eventId"=orig."id";
 IF commission+seller<>v."amount" THEN RAISE EXCEPTION 'BE09_CHARGEBACK_ORIGINAL_UNBALANCED'; END IF;
 fee_part:=floor((commission*e."amount"+v."amount"/2)/v."amount");
 IF fee_part<0 OR fee_part>e."amount" OR e."amount"-fee_part>seller THEN
 RAISE EXCEPTION 'BE09_CHARGEBACK_ALLOCATION_INVALID'; END IF;
 INSERT INTO public."MarketplaceLedgerEvent"("id","tenantId","requestId","eventReference","eventType","countryCode","currency","sourceSnapshot","status")
 VALUES(journal,p_tenant,orig."requestId",'chargeback_'||e."id",'VERIFIED_CHARGEBACK_LOSS','RW','RWF',
 jsonb_build_object('originalTransactionId',v."id",'originalEventId',orig."id",'evidenceId',e."id",'amount',e."amount"::text,'commissionReversal',fee_part::bigint::text,'sellerReversal',(e."amount"-fee_part)::bigint::text),'DRAFT');
 IF e."amount"-fee_part>0 THEN
 INSERT INTO public."MarketplaceLedgerEntry"("id","eventId","tenantId","accountCode","side","amount")
 VALUES(journal||'_seller',journal,p_tenant,'SELLER_PAYABLE_PENDING','DEBIT',(e."amount"-fee_part)::bigint); END IF;
 IF fee_part>0 THEN
 INSERT INTO public."MarketplaceLedgerEntry"("id","eventId","tenantId","accountCode","side","amount")
 VALUES(journal||'_commission',journal,p_tenant,'PLATFORM_COMMISSION_PENDING','DEBIT',fee_part::bigint); END IF;
 INSERT INTO public."MarketplaceLedgerEntry"("id","eventId","tenantId","accountCode","side","amount")
 VALUES(journal||'_processor',journal,p_tenant,'PROCESSOR_RECEIVABLE','CREDIT',e."amount");
 SELECT COALESCE(SUM("amount") FILTER(WHERE "side"='DEBIT'),0),
        COALESCE(SUM("amount") FILTER(WHERE "side"='CREDIT'),0)
 INTO balance_debit,balance_credit FROM public."MarketplaceLedgerEntry"
 WHERE "tenantId"=p_tenant AND "eventId"=journal;
 IF balance_debit<>e."amount" OR balance_credit<>e."amount"
 THEN RAISE EXCEPTION 'BE09_CHARGEBACK_JOURNAL_UNBALANCED' USING ERRCODE='23514'; END IF;
 UPDATE public."MarketplaceLedgerEvent" SET "status"='POSTED',"postedAt"=transaction_timestamp()
  WHERE "id"=journal AND "tenantId"=p_tenant AND "status"='DRAFT';
 IF NOT FOUND THEN RAISE EXCEPTION 'BE09_CHARGEBACK_POST_FAILED'; END IF;
 RETURN QUERY SELECT 'NEW'::text,journal,e."amount";
END $fn$;
ALTER FUNCTION public."marketplaceBE09PostVerifiedChargebackLoss"(text,text) OWNER TO storvex_marketplace_ledger_owner;
REVOKE ALL ON FUNCTION public."marketplaceBE09PostVerifiedChargebackLoss"(text,text) FROM PUBLIC;
-- Intentionally NO executor grant until the trusted provider writer and case ledger
-- lifecycle have passed full database security acceptance.
