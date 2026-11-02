-- STORVEX BE-10 / isolated development contract. DRAFT reservations only.
-- No payout, approval, provider transfer, settlement state change, or public grants.
CREATE TABLE public."MarketplaceBE10EligibilityEvidence" (
 "tenantId" text PRIMARY KEY, "sellerKycVerified" boolean NOT NULL DEFAULT false,
 "destinationVerified" boolean NOT NULL DEFAULT false,
 "providerMethodApproved" boolean NOT NULL DEFAULT false,
 "manualReviewCleared" boolean NOT NULL DEFAULT false,
 "evidenceReference" text NOT NULL,
 "verifiedAt" timestamptz NOT NULL,
 FOREIGN KEY ("tenantId") REFERENCES public."Tenant"("id") ON DELETE RESTRICT
);
CREATE TABLE public."MarketplaceBE10ReconciliationEvidence" (
 "id" text PRIMARY KEY, "tenantId" text NOT NULL, "transactionId" text NOT NULL,
 "verifiedAmount" bigint NOT NULL CHECK ("verifiedAmount">0),
 "currency" text NOT NULL CHECK("currency"='RWF'),
 "providerReference" text NOT NULL,
 "evidenceReference" text NOT NULL,
 "verifiedAt" timestamptz NOT NULL,
 UNIQUE("tenantId","transactionId"),
 FOREIGN KEY("transactionId","tenantId") REFERENCES public."MarketplaceVerifiedTransaction"("id","tenantId") ON DELETE RESTRICT
);
CREATE TABLE public."MarketplaceBE10DryRunReservation" (
 "id" text PRIMARY KEY, "tenantId" text NOT NULL, "transactionId" text NOT NULL,
 "idempotencyKey" text NOT NULL, "settlementReference" text NOT NULL,
 "currency" text NOT NULL CHECK("currency"='RWF'),
 "amount" bigint NOT NULL CHECK("amount">0),
 "status" text NOT NULL DEFAULT 'DRY_RUN_RESERVED' CHECK("status"='DRY_RUN_RESERVED'),
 "createdAt" timestamptz NOT NULL DEFAULT transaction_timestamp(),
 UNIQUE("tenantId","idempotencyKey"), UNIQUE("tenantId","settlementReference"),
 UNIQUE("tenantId","transactionId"),
 FOREIGN KEY("transactionId","tenantId") REFERENCES public."MarketplaceVerifiedTransaction"("id","tenantId") ON DELETE RESTRICT
);
CREATE TABLE public."MarketplaceBE10OrchestrationAudit" (
 "id" text PRIMARY KEY, "tenantId" text NOT NULL, "reservationId" text NOT NULL UNIQUE,
 "eventType" text NOT NULL CHECK("eventType"='DRY_RUN_RESERVATION_CREATED'),
 "snapshot" jsonb NOT NULL, "createdAt" timestamptz NOT NULL DEFAULT transaction_timestamp(),
 FOREIGN KEY("reservationId") REFERENCES public."MarketplaceBE10DryRunReservation"("id") ON DELETE RESTRICT
);
CREATE FUNCTION public."marketplaceBE10Immutable"() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$ BEGIN
 RAISE EXCEPTION 'BE10_IMMUTABLE_HISTORY' USING ERRCODE='23514'; END $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['MarketplaceBE10EligibilityEvidence','MarketplaceBE10ReconciliationEvidence','MarketplaceBE10DryRunReservation','MarketplaceBE10OrchestrationAudit'] LOOP
 EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',t);
 EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public."marketplaceBE10Immutable"()', 'be10_immutable_'||t,t);
 EXECUTE format('GRANT SELECT ON public.%I TO storvex_marketplace_ledger_owner',t);
 EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO storvex_marketplace_ledger_owner USING (true)','be10_read_'||t,t);
 END LOOP;
END $$;
GRANT INSERT ON public."MarketplaceBE10DryRunReservation",public."MarketplaceBE10OrchestrationAudit" TO storvex_marketplace_ledger_owner;
CREATE POLICY "be10_reservation_insert" ON public."MarketplaceBE10DryRunReservation" FOR INSERT TO storvex_marketplace_ledger_owner WITH CHECK(true);
CREATE POLICY "be10_audit_insert" ON public."MarketplaceBE10OrchestrationAudit" FOR INSERT TO storvex_marketplace_ledger_owner WITH CHECK(true);
GRANT SELECT ON public."MarketplaceVerifiedTransaction",public."MarketplaceLedgerEvent",public."MarketplaceLedgerEntry",
 public."MarketplaceBE09SettlementHold",public."MarketplaceSettlementItem",public."MarketplaceRefund",
 public."MarketplaceBE09OutcomeReconciliation" TO storvex_marketplace_ledger_owner;
CREATE FUNCTION public."marketplaceBE10ReserveDryRun"(
 p_tenant text,p_transaction text,p_id text,p_reference text,p_key text,p_amount bigint
) RETURNS TABLE(disposition text,reservation_id text,seller_payable bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE tx record;elig record;rec record;prior record;orig record;
 pay numeric; credit numeric;debit numeric; r_count bigint;
BEGIN
 IF p_tenant IS NULL OR p_tenant !~ '^[A-Za-z0-9_-]{1,100}$'
 OR p_transaction IS NULL OR p_transaction !~ '^[A-Za-z0-9_-]{1,100}$'
 OR p_id IS NULL OR p_id !~ '^[A-Za-z0-9_-]{1,100}$'
 OR p_reference IS NULL OR p_reference !~ '^[A-Za-z0-9_-]{1,100}$'
 OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9_-]{1,100}$'
 OR p_amount IS NULL OR p_amount<=0
 THEN RAISE EXCEPTION 'BE10_INVALID_REQUEST' USING ERRCODE='22023'; END IF;
 SELECT * INTO tx FROM public."MarketplaceVerifiedTransaction"
 WHERE "tenantId"=p_tenant AND "id"=p_transaction FOR UPDATE;
 IF NOT FOUND OR tx."currency"<>'RWF' OR tx."provider"<>'FLUTTERWAVE'
 THEN RAISE EXCEPTION 'BE10_TRANSACTION_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO prior FROM public."MarketplaceBE10DryRunReservation" WHERE "tenantId"=p_tenant AND "idempotencyKey"=p_key;
 IF FOUND THEN
 IF prior."id"<>p_id OR prior."transactionId"<>p_transaction OR prior."settlementReference"<>p_reference OR prior."amount"<>p_amount
 THEN RAISE EXCEPTION 'BE10_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505'; END IF;
 RETURN QUERY SELECT 'DUPLICATE'::text,prior."id",prior."amount"; RETURN;
 END IF;
 SELECT * INTO elig FROM public."MarketplaceBE10EligibilityEvidence" WHERE "tenantId"=p_tenant;
 IF NOT FOUND OR elig."sellerKycVerified" IS NOT TRUE OR elig."destinationVerified" IS NOT TRUE
 OR elig."providerMethodApproved" IS NOT TRUE OR elig."manualReviewCleared" IS NOT TRUE
 OR elig."verifiedAt">transaction_timestamp() OR elig."verifiedAt"<transaction_timestamp()-interval '30 days'
 THEN RAISE EXCEPTION 'BE10_KYC_DESTINATION_OR_MANUAL_REVIEW_REQUIRED' USING ERRCODE='42501'; END IF;
 SELECT * INTO rec FROM public."MarketplaceBE10ReconciliationEvidence" WHERE "tenantId"=p_tenant AND "transactionId"=p_transaction;
 IF NOT FOUND OR rec."verifiedAmount"<>tx."amount" OR rec."verifiedAt">transaction_timestamp()
 OR rec."currency"<>tx."currency" OR rec."providerReference"<>tx."providerTransactionId"
 THEN RAISE EXCEPTION 'BE10_RECONCILIATION_REQUIRED' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public."MarketplaceBE09SettlementHold" WHERE "tenantId"=p_tenant AND "transactionId"=p_transaction)
 OR EXISTS(SELECT 1 FROM public."MarketplaceRefund" WHERE "tenantId"=p_tenant AND "transactionId"=p_transaction AND "status" IN ('REQUESTED','PROCESSING','SUCCEEDED'))
 OR EXISTS(SELECT 1 FROM public."MarketplaceSettlementItem" WHERE "tenantId"=p_tenant AND "transactionId"=p_transaction)
 OR EXISTS(SELECT 1 FROM public."MarketplaceBE10DryRunReservation" WHERE "tenantId"=p_tenant AND "transactionId"=p_transaction)
 OR EXISTS(SELECT 1 FROM public."MarketplaceLedgerEvent" WHERE "tenantId"=p_tenant AND "status"='POSTED'
   AND "eventType" IN ('VERIFIED_REFUND_REVERSAL','VERIFIED_CHARGEBACK_LOSS') AND "sourceSnapshot"->>'originalTransactionId'=p_transaction)
 THEN RAISE EXCEPTION 'BE10_RISK_OR_RESERVATION_CONFLICT' USING ERRCODE='42501'; END IF;
 SELECT * INTO orig FROM public."MarketplaceLedgerEvent" WHERE "tenantId"=p_tenant AND "verifiedTransactionId"=p_transaction
 AND "eventType"='PLATFORM_PAYMENT_ALLOCATION' AND "status"='POSTED';
 IF NOT FOUND THEN RAISE EXCEPTION 'BE10_POSTED_ALLOCATION_REQUIRED' USING ERRCODE='42501'; END IF;
 SELECT COALESCE(SUM("amount") FILTER(WHERE "accountCode"='SELLER_PAYABLE_PENDING' AND "side"='CREDIT'),0),
 COALESCE(SUM("amount") FILTER(WHERE "side"='DEBIT'),0),COALESCE(SUM("amount") FILTER(WHERE "side"='CREDIT'),0)
 INTO pay,debit,credit FROM public."MarketplaceLedgerEntry" WHERE "tenantId"=p_tenant AND "eventId"=orig."id";
 IF debit<>credit OR pay<=0 OR pay<>p_amount OR pay>tx."amount"
 THEN RAISE EXCEPTION 'BE10_SELLER_PAYABLE_MISMATCH' USING ERRCODE='42501'; END IF;
 INSERT INTO public."MarketplaceBE10DryRunReservation"
 ("id","tenantId","transactionId","idempotencyKey","settlementReference","currency","amount")
 VALUES(p_id,p_tenant,p_transaction,p_key,p_reference,'RWF',p_amount);
 INSERT INTO public."MarketplaceBE10OrchestrationAudit"("id","tenantId","reservationId","eventType","snapshot")
 VALUES('audit_'||p_id,p_tenant,p_id,'DRY_RUN_RESERVATION_CREATED',jsonb_build_object(
 'transactionId',p_transaction,'settlementReference',p_reference,'amount',p_amount::text,
 'eligibilityEvidence',elig."evidenceReference",'reconciliationEvidence',rec."evidenceReference",'postingEvent',orig."id",'payoutAuthorized',false));
 RETURN QUERY SELECT 'NEW'::text,p_id,p_amount;
END $fn$;
ALTER FUNCTION public."marketplaceBE10ReserveDryRun"(text,text,text,text,text,bigint) OWNER TO storvex_marketplace_ledger_owner;
REVOKE ALL ON FUNCTION public."marketplaceBE10ReserveDryRun"(text,text,text,text,text,bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION public."marketplaceBE10Immutable"() FROM PUBLIC;
-- Absolutely NO EXECUTE grant. Testing can grant temporarily inside a disposable database.
-- The eligibility/reconciliation custody tables have NO INSERT grants to app or executor.
