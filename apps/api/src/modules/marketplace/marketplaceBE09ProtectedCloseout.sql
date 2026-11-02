-- STORVEX BE-09 / restricted cancellation and provider-outcome reconciliation.
-- Development acceptance only. No public/app execution authority, no provider calls.
CREATE TABLE public."MarketplaceBE09CancellationAudit" (
 "id" text PRIMARY KEY, "tenantId" text NOT NULL, "requestId" text NOT NULL,
 "reference" text NOT NULL, "priorStatus" text NOT NULL,
 "decision" text NOT NULL CHECK("decision"='CANCELLED_UNPAID_NO_INTENT'),
 "createdAt" timestamptz NOT NULL DEFAULT transaction_timestamp(),
 UNIQUE("tenantId","reference"),
 FOREIGN KEY("requestId","tenantId") REFERENCES public."MarketplaceRequest"("id","tenantId") ON DELETE RESTRICT
);
CREATE TABLE public."MarketplaceBE09OutcomeReconciliation" (
 "id" text PRIMARY KEY, "tenantId" text NOT NULL, "transactionId" text NOT NULL,
 "evidenceId" text NOT NULL, "status" text NOT NULL CHECK("status" IN ('MATCHED','MISMATCHED')),
 "observedAmount" bigint NOT NULL CHECK("observedAmount">0),
 "journalAmount" bigint NOT NULL CHECK("journalAmount">=0),
 "createdAt" timestamptz NOT NULL DEFAULT transaction_timestamp(),
 UNIQUE("tenantId","evidenceId"),
 FOREIGN KEY("transactionId","tenantId") REFERENCES public."MarketplaceVerifiedTransaction"("id","tenantId") ON DELETE RESTRICT,
 FOREIGN KEY("evidenceId") REFERENCES public."MarketplaceBE09ProviderOutcomeEvidence"("id") ON DELETE RESTRICT
);
CREATE FUNCTION public."marketplaceBE09CloseoutImmutable"() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
 BEGIN RAISE EXCEPTION 'BE09_CLOSEOUT_IMMUTABLE' USING ERRCODE='23514'; END $$;
CREATE TRIGGER "BE09_cancel_audit_immutable" BEFORE UPDATE OR DELETE ON public."MarketplaceBE09CancellationAudit"
 FOR EACH ROW EXECUTE FUNCTION public."marketplaceBE09CloseoutImmutable"();
CREATE TRIGGER "BE09_reconcile_immutable" BEFORE UPDATE OR DELETE ON public."MarketplaceBE09OutcomeReconciliation"
 FOR EACH ROW EXECUTE FUNCTION public."marketplaceBE09CloseoutImmutable"();
ALTER TABLE public."MarketplaceBE09CancellationAudit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceBE09CancellationAudit" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceBE09OutcomeReconciliation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceBE09OutcomeReconciliation" FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public."MarketplaceBE09CancellationAudit",public."MarketplaceBE09OutcomeReconciliation" FROM PUBLIC;
GRANT SELECT,INSERT ON public."MarketplaceBE09CancellationAudit",public."MarketplaceBE09OutcomeReconciliation" TO storvex_marketplace_ledger_owner;
CREATE POLICY "BE09_cancel_owner" ON public."MarketplaceBE09CancellationAudit" FOR ALL TO storvex_marketplace_ledger_owner USING(true) WITH CHECK(true);
CREATE POLICY "BE09_reconcile_owner" ON public."MarketplaceBE09OutcomeReconciliation" FOR ALL TO storvex_marketplace_ledger_owner USING(true) WITH CHECK(true);
GRANT SELECT,UPDATE ON public."MarketplaceRequest" TO storvex_marketplace_ledger_owner;
GRANT SELECT ON public."MarketplacePaymentIntent",public."MarketplaceLedgerEvent",public."MarketplaceBE09ProviderOutcomeEvidence" TO storvex_marketplace_ledger_owner;
CREATE FUNCTION public."marketplaceBE09CancelUnpaidRequest"(p_tenant text,p_request text,p_reference text)
 RETURNS TABLE(disposition text,request_id text)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
 DECLARE r record; old_audit record;
 BEGIN
 IF p_tenant IS NULL OR p_tenant !~ '^[A-Za-z0-9_-]{1,100}$'
 OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9_-]{1,100}$'
 OR p_reference IS NULL OR p_reference !~ '^[A-Za-z0-9_-]{1,100}$'
 THEN RAISE EXCEPTION 'BE09_CANCEL_INVALID' USING ERRCODE='22023'; END IF;
 SELECT * INTO r FROM public."MarketplaceRequest" WHERE "id"=p_request AND "tenantId"=p_tenant FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'BE09_CANCEL_REQUEST_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO old_audit FROM public."MarketplaceBE09CancellationAudit"
 WHERE "tenantId"=p_tenant AND "reference"=p_reference;
 IF FOUND THEN
 IF old_audit."requestId"<>p_request OR old_audit."decision"<>'CANCELLED_UNPAID_NO_INTENT'
 THEN RAISE EXCEPTION 'BE09_CANCEL_REFERENCE_CONFLICT' USING ERRCODE='23505'; END IF;
 RETURN QUERY SELECT 'DUPLICATE'::text,p_request; RETURN;
 END IF;
 IF r."status" NOT IN ('REQUESTED','CONFIRMED','PREPARING','READY_FOR_PICKUP','OUT_FOR_DELIVERY')
 OR EXISTS(SELECT 1 FROM public."MarketplacePaymentIntent" WHERE "tenantId"=p_tenant AND "requestId"=p_request)
 OR EXISTS(SELECT 1 FROM public."MarketplaceLedgerEvent" WHERE "tenantId"=p_tenant AND "requestId"=p_request)
 THEN RAISE EXCEPTION 'BE09_CANCEL_FINANCIAL_OR_STATE_REVIEW_REQUIRED' USING ERRCODE='42501'; END IF;
 UPDATE public."MarketplaceRequest" SET "status"='CANCELLED',"cancelledAt"=transaction_timestamp(),"updatedAt"=transaction_timestamp()
 WHERE "id"=p_request AND "tenantId"=p_tenant AND "status"=r."status";
 IF NOT FOUND THEN RAISE EXCEPTION 'BE09_CANCEL_CONCURRENT_STATE_CHANGED'; END IF;
 INSERT INTO public."MarketplaceBE09CancellationAudit"("id","tenantId","requestId","reference","priorStatus","decision")
 VALUES('be09_cancel_'||p_reference,p_tenant,p_request,p_reference,r."status"::text,'CANCELLED_UNPAID_NO_INTENT');
 RETURN QUERY SELECT 'NEW'::text,p_request;
 END $fn$;
CREATE FUNCTION public."marketplaceBE09ReconcileCapturedOutcome"(p_tenant text,p_evidence text)
 RETURNS TABLE(disposition text,reconciliation_id text,result text)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
 DECLARE e record; tx record; prior record; j record; actual bigint; state text; rid text;
 BEGIN
 IF p_tenant IS NULL OR p_tenant !~ '^[A-Za-z0-9_-]{1,100}$'
 OR p_evidence IS NULL OR p_evidence !~ '^[A-Za-z0-9_-]{1,100}$'
 THEN RAISE EXCEPTION 'BE09_RECONCILIATION_INVALID' USING ERRCODE='22023'; END IF;
 SELECT * INTO e FROM public."MarketplaceBE09ProviderOutcomeEvidence"
 WHERE "id"=p_evidence AND "tenantId"=p_tenant AND "kind"='CHARGEBACK' AND "outcome"='lost';
 IF NOT FOUND THEN RAISE EXCEPTION 'BE09_RECONCILIATION_VERIFIED_EVIDENCE_REQUIRED' USING ERRCODE='42501'; END IF;
 SELECT * INTO tx FROM public."MarketplaceVerifiedTransaction"
 WHERE "tenantId"=p_tenant AND "id"=e."transactionId" FOR UPDATE;
 IF NOT FOUND OR tx."provider"<>'FLUTTERWAVE' OR tx."currency"<>'RWF'
 OR tx."providerTransactionId"<>e."providerTransactionId"
 THEN RAISE EXCEPTION 'BE09_RECONCILIATION_TRANSACTION_DENIED' USING ERRCODE='42501'; END IF;
 rid:='be09_rec_'||e."id";
 SELECT * INTO prior FROM public."MarketplaceBE09OutcomeReconciliation"
 WHERE "tenantId"=p_tenant AND "evidenceId"=e."id";
 IF FOUND THEN RETURN QUERY SELECT 'DUPLICATE'::text,prior."id",prior."status"; RETURN; END IF;
 SELECT * INTO j FROM public."MarketplaceLedgerEvent"
 WHERE "tenantId"=p_tenant AND "eventReference"='chargeback_'||e."id"
 AND "eventType"='VERIFIED_CHARGEBACK_LOSS' AND "status"='POSTED'
 AND "sourceSnapshot"->>'evidenceId'=e."id";
 IF FOUND THEN
 SELECT COALESCE(SUM("amount") FILTER(WHERE "side"='CREDIT' AND "accountCode"='PROCESSOR_RECEIVABLE'),0)
 INTO actual FROM public."MarketplaceLedgerEntry" WHERE "tenantId"=p_tenant AND "eventId"=j."id";
 ELSE actual:=0; END IF;
 state:=CASE WHEN actual=e."amount" THEN 'MATCHED' ELSE 'MISMATCHED' END;
 INSERT INTO public."MarketplaceBE09OutcomeReconciliation"("id","tenantId","transactionId","evidenceId","status","observedAmount","journalAmount")
 VALUES(rid,p_tenant,tx."id",e."id",state,e."amount",actual);
 RETURN QUERY SELECT 'NEW'::text,rid,state;
 END $fn$;
ALTER FUNCTION public."marketplaceBE09CancelUnpaidRequest"(text,text,text) OWNER TO storvex_marketplace_ledger_owner;
ALTER FUNCTION public."marketplaceBE09ReconcileCapturedOutcome"(text,text) OWNER TO storvex_marketplace_ledger_owner;
REVOKE ALL ON FUNCTION public."marketplaceBE09CancelUnpaidRequest"(text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public."marketplaceBE09ReconcileCapturedOutcome"(text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public."marketplaceBE09CloseoutImmutable"() FROM PUBLIC;
-- No app or operator EXECUTE grants; protected source-only contracts.
