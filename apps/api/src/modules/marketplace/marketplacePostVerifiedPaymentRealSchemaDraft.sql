-- BE-08 REAL-SCHEMA POSTING DRAFT. NOT A MIGRATION; NO EXECUTE GRANTS.
-- Preconditions: approved versioned payment-intent snapshots; verified transaction
-- commissionSnapshot generated exclusively from locked payment-intent state;
-- dedicated ledger owner and immutable ledger trigger installed by DB-04.
-- For disposable PostgreSQL review only. LIVE FINANCIAL OPERATIONS DISABLED.
CREATE FUNCTION public."marketplacePostVerifiedPaymentRealSchemaDraft"(
 p_tenant text,p_verified text
) RETURNS TABLE(disposition text,ledger_event_id text,journal_lines integer)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE v record; i record; prior record; rate integer; base bigint; commission bigint;
 seller bigint; event_id text; entries integer; debit_total numeric; credit_total numeric;
 snapshot jsonb; ev_snapshot jsonb;
BEGIN
 IF p_tenant IS NULL OR p_tenant !~ '^[A-Za-z0-9_-]{1,100}$'
 OR p_verified IS NULL OR p_verified !~ '^[A-Za-z0-9_-]{1,100}$' THEN
  RAISE EXCEPTION 'BE08_INVALID_ID' USING ERRCODE='22023'; END IF;
 -- Advisory lock serializes same verification even when the first row is absent.
 PERFORM pg_advisory_xact_lock(hashtextextended('be08:real:'||p_verified,0));
 SELECT * INTO v FROM public."MarketplaceVerifiedTransaction"
 WHERE "id"=p_verified AND "tenantId"=p_tenant FOR UPDATE;
 IF v."id" IS NULL OR v."provider" <> 'FLUTTERWAVE'
  OR v."verifiedAt" IS NULL OR v."amount" <= 0
  OR v."commissionSnapshot" IS NULL THEN
   RAISE EXCEPTION 'BE08_VERIFIED_EVIDENCE_REQUIRED' USING ERRCODE='42501'; END IF;
 SELECT * INTO i FROM public."MarketplacePaymentIntent"
 WHERE "id"=v."intentId" AND "tenantId"=p_tenant FOR UPDATE;
 IF i."id" IS NULL OR i."amount"<>v."amount" OR i."currency"<>v."currency"
 OR i."status" NOT IN ('PROCESSING','POSTED')
 OR i."commissionPolicyId" IS NULL OR i."commissionBaseAmount" IS NULL
 OR i."commissionRateBps" IS NULL OR i."commissionBaseKind" IS NULL
 OR i."commissionApprovedAt" IS NULL OR i."amount"<=0
 OR i."commissionBaseAmount"<0 OR i."commissionBaseAmount">i."amount"
 OR i."commissionRateBps" NOT BETWEEN 0 AND 10000
 OR i."countryCode"<>'RW' OR i."currency"<>'RWF' THEN
  RAISE EXCEPTION 'BE08_INTENT_POLICY_MISMATCH' USING ERRCODE='42501'; END IF;
 -- Snapshot equality is structural: no mutable policy lookup after approval.
 snapshot:=jsonb_build_object(
 'policyId',i."commissionPolicyId",'baseAmount',i."commissionBaseAmount"::text,
 'rateBps',i."commissionRateBps",'baseKind',i."commissionBaseKind",
 'approvedAt',to_char(i."commissionApprovedAt",'YYYY-MM-DD"T"HH24:MI:SS.MS'));
 IF v."commissionSnapshot"::jsonb IS DISTINCT FROM snapshot THEN
  RAISE EXCEPTION 'BE08_SNAPSHOT_MISMATCH' USING ERRCODE='42501'; END IF;
 SELECT * INTO prior FROM public."MarketplaceLedgerEvent"
 WHERE "tenantId"=p_tenant AND "verifiedTransactionId"=p_verified;
 IF prior."id" IS NOT NULL THEN
  IF prior."requestId" IS DISTINCT FROM i."requestId"
  OR prior."currency" IS DISTINCT FROM i."currency"
  OR prior."countryCode" IS DISTINCT FROM i."countryCode"
  OR prior."status" IS DISTINCT FROM 'POSTED'
  OR prior."sourceSnapshot"::jsonb IS DISTINCT FROM snapshot THEN
   RAISE EXCEPTION 'BE08_EXISTING_POSTING_CONFLICT' USING ERRCODE='23505'; END IF;
  SELECT count(*)::integer,
  coalesce(sum("amount") FILTER(WHERE "side"='DEBIT'),0),
  coalesce(sum("amount") FILTER(WHERE "side"='CREDIT'),0)
  INTO entries,debit_total,credit_total FROM public."MarketplaceLedgerEntry"
  WHERE "tenantId"=p_tenant AND "eventId"=prior."id";
  IF entries<2 OR debit_total<>credit_total OR debit_total<>v."amount" THEN
   RAISE EXCEPTION 'BE08_EXISTING_JOURNAL_UNBALANCED'; END IF;
  RETURN QUERY SELECT 'DUPLICATE'::text,prior."id",entries;RETURN;
 END IF;
 IF i."status"<>'PROCESSING' THEN RAISE EXCEPTION 'BE08_NOT_READY'; END IF;
 IF i."commissionBaseKind" NOT IN ('ITEM_SUBTOTAL','GROSS')
 OR (i."commissionBaseKind"='GROSS' AND i."commissionBaseAmount"<>i."amount")
 THEN RAISE EXCEPTION 'BE08_INVALID_BASE'; END IF;
 commission:=floor((i."commissionBaseAmount"::numeric*i."commissionRateBps"+5000)/10000)::bigint;
 -- Fees are deliberately zero until a trusted, immutable fee source is integrated.
 -- Never represent unverified provider fees as collected or owed.
 IF commission<0 OR commission>v."amount" THEN RAISE EXCEPTION 'BE08_INVALID_ALLOCATION'; END IF;
 seller:=v."amount"-commission;
 event_id:='be08_'||p_verified;
 INSERT INTO public."MarketplaceLedgerEvent"(
 "id","tenantId","requestId","verifiedTransactionId","eventReference",
 "eventType","countryCode","currency","sourceSnapshot","status","postedAt")
 VALUES(event_id,p_tenant,i."requestId",p_verified,'verified_'||p_verified,
 'PLATFORM_PAYMENT_ALLOCATION',i."countryCode",i."currency",snapshot,'DRAFT',NULL);
 INSERT INTO public."MarketplaceLedgerEntry"("id","eventId","tenantId","accountCode","side","amount")
 VALUES('be08_dr_'||p_verified,event_id,p_tenant,'PROCESSOR_RECEIVABLE','DEBIT',v."amount");
 IF seller>0 THEN
 INSERT INTO public."MarketplaceLedgerEntry"("id","eventId","tenantId","accountCode","side","amount")
 VALUES('be08_seller_'||p_verified,event_id,p_tenant,'SELLER_PAYABLE_PENDING','CREDIT',seller); END IF;
 IF commission>0 THEN
 INSERT INTO public."MarketplaceLedgerEntry"("id","eventId","tenantId","accountCode","side","amount")
 VALUES('be08_comm_'||p_verified,event_id,p_tenant,'PLATFORM_COMMISSION_PENDING','CREDIT',commission); END IF;
 SELECT count(*)::integer,
 coalesce(sum("amount") FILTER(WHERE "side"='DEBIT'),0),
 coalesce(sum("amount") FILTER(WHERE "side"='CREDIT'),0)
 INTO entries,debit_total,credit_total FROM public."MarketplaceLedgerEntry"
 WHERE "tenantId"=p_tenant AND "eventId"=event_id;
 IF entries<2 OR debit_total<>credit_total OR debit_total<>v."amount" THEN
  RAISE EXCEPTION 'BE08_JOURNAL_IMBALANCE';END IF;

 UPDATE public."MarketplaceLedgerEvent"
 SET "status"='POSTED',
     "postedAt"=transaction_timestamp()
 WHERE "id"=event_id AND "tenantId"=p_tenant
   AND "status"='DRAFT';

 IF NOT FOUND THEN
  RAISE EXCEPTION 'BE08_POSTING_TRANSITION_FAILED';
 END IF;

 RETURN QUERY SELECT 'NEW'::text,event_id,entries;
END $fn$;
REVOKE ALL ON FUNCTION public."marketplacePostVerifiedPaymentRealSchemaDraft"(text,text) FROM PUBLIC;
-- SECURITY INVOKER: deliberately cannot execute under application role or
-- existing ledger owner separation. No grants/owner transfers/API mounting.
