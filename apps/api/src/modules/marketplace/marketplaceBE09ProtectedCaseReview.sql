-- BE-09 restricted dispute/chargeback and reconciliation REVIEW execution.
-- Source-only, never a production migration; no provider-verified outcomes.
-- A hold is informational until settlement eligibility explicitly reads it.

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='storvex_marketplace_ledger_owner' AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls)
    OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='be08_restricted_executor' AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls)
  THEN RAISE EXCEPTION 'BE09_RESTRICTED_ROLES_MISSING'; END IF;
END $roles$;

-- The case and lifecycle tables must be installed first.
GRANT SELECT, INSERT ON public."MarketplaceBE09FinancialCase", public."MarketplaceBE09FinancialCaseEvent",
  public."MarketplaceBE09CaseTransition", public."MarketplaceBE09SettlementHold",
  public."MarketplaceBE09ReconciliationDecision"
TO storvex_marketplace_ledger_owner;
GRANT SELECT ON public."MarketplaceVerifiedTransaction" TO storvex_marketplace_ledger_owner;

CREATE POLICY "BE09_case_review_owner" ON public."MarketplaceBE09FinancialCase"
 FOR ALL TO storvex_marketplace_ledger_owner USING (true) WITH CHECK (true);
CREATE POLICY "BE09_event_review_owner" ON public."MarketplaceBE09FinancialCaseEvent"
 FOR ALL TO storvex_marketplace_ledger_owner USING (true) WITH CHECK (true);
CREATE POLICY "BE09_transition_review_owner" ON public."MarketplaceBE09CaseTransition"
 FOR ALL TO storvex_marketplace_ledger_owner USING (true) WITH CHECK (true);
CREATE POLICY "BE09_hold_review_owner" ON public."MarketplaceBE09SettlementHold"
 FOR ALL TO storvex_marketplace_ledger_owner USING (true) WITH CHECK (true);
CREATE POLICY "BE09_reconciliation_review_owner" ON public."MarketplaceBE09ReconciliationDecision"
 FOR ALL TO storvex_marketplace_ledger_owner USING (true) WITH CHECK (true);

CREATE FUNCTION public."marketplaceBE09RecordProtectedCaseReview"(
  p_tenant text, p_transaction text, p_case text, p_reference text,
  p_type text, p_amount bigint
) RETURNS TABLE(disposition text, case_id text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp
AS $fn$
DECLARE v record; prior record; hold_reason text; event_type text;
BEGIN
  IF p_tenant IS NULL OR p_tenant !~ '^[A-Za-z0-9_-]{1,100}$'
    OR p_transaction IS NULL OR p_transaction !~ '^[A-Za-z0-9_-]{1,100}$'
    OR p_case IS NULL OR p_case !~ '^[A-Za-z0-9_-]{1,100}$'
    OR p_reference IS NULL OR p_reference !~ '^[A-Za-z0-9_-]{1,100}$'
    OR p_type NOT IN ('DISPUTE','CHARGEBACK','REFUND_REVIEW','RECONCILIATION')
    OR p_amount IS NULL OR p_amount < 0
  THEN RAISE EXCEPTION 'BE09_INVALID_CASE_REVIEW' USING ERRCODE='22023'; END IF;

  SELECT * INTO v FROM public."MarketplaceVerifiedTransaction"
  WHERE "tenantId"=p_tenant AND "id"=p_transaction FOR UPDATE;
  IF NOT FOUND OR v."currency"<>'RWF' OR v."provider"<>'FLUTTERWAVE' OR p_amount>v."amount"
  THEN RAISE EXCEPTION 'BE09_CASE_TRANSACTION_DENIED' USING ERRCODE='42501'; END IF;

  SELECT * INTO prior FROM public."MarketplaceBE09FinancialCase"
  WHERE "tenantId"=p_tenant AND "caseReference"=p_reference;
  IF FOUND THEN
    IF prior."id"<>p_case OR prior."transactionId"<>p_transaction
       OR prior."caseType"<>p_type OR prior."amount"<>p_amount
    THEN RAISE EXCEPTION 'BE09_CASE_REFERENCE_CONFLICT' USING ERRCODE='23505'; END IF;
    RETURN QUERY SELECT 'DUPLICATE'::text,p_case; RETURN;
  END IF;

  INSERT INTO public."MarketplaceBE09FinancialCase"
   ("id","tenantId","transactionId","caseReference","caseType","currency","amount")
  VALUES (p_case,p_tenant,p_transaction,p_reference,p_type,'RWF',p_amount);
  INSERT INTO public."MarketplaceBE09FinancialCaseEvent"
   ("id","tenantId","caseId","eventReference","eventType","evidence")
  VALUES ('event_'||p_case,p_tenant,p_case,'opened_'||p_case,'CASE_OPENED_FOR_REVIEW',
    jsonb_build_object('reviewOnly',true,'providerVerified',false,'accountingPosted',false));

  event_type:=CASE p_type WHEN 'DISPUTE' THEN 'DISPUTE_OPENED'
    WHEN 'CHARGEBACK' THEN 'CHARGEBACK_OPENED'
    WHEN 'REFUND_REVIEW' THEN 'REFUND_REVIEW_OPENED'
    ELSE 'RECONCILIATION_REVIEW_OPENED' END;
  INSERT INTO public."MarketplaceBE09CaseTransition"
   ("id","tenantId","caseId","eventReference","eventType","evidenceReference")
  VALUES ('transition_'||p_case,p_tenant,p_case,'transition_'||p_case,event_type,'unverified_'||p_case);

  hold_reason:=CASE p_type WHEN 'RECONCILIATION' THEN 'RECONCILIATION_MISMATCH' ELSE p_type END;
  INSERT INTO public."MarketplaceBE09SettlementHold"
   ("id","tenantId","transactionId","caseId","holdReference","reason")
  VALUES ('hold_'||p_case,p_tenant,p_transaction,p_case,'hold_'||p_case,hold_reason);

  RETURN QUERY SELECT 'NEW'::text,p_case;
END $fn$;

CREATE FUNCTION public."marketplaceBE09RecordReconciliationReview"(
 p_tenant text,p_transaction text,p_id text,p_provider text,p_reference text,p_observed bigint
) RETURNS TABLE(disposition text, decision_id text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp
AS $fn$
DECLARE v record; prior record; decided text;
BEGIN
  IF p_tenant IS NULL OR p_tenant !~ '^[A-Za-z0-9_-]{1,100}$'
     OR p_transaction IS NULL OR p_transaction !~ '^[A-Za-z0-9_-]{1,100}$'
     OR p_id IS NULL OR p_id !~ '^[A-Za-z0-9_-]{1,100}$'
     OR p_reference IS NULL OR p_reference !~ '^[A-Za-z0-9_-]{1,100}$'
     OR p_provider IS DISTINCT FROM 'FLUTTERWAVE' OR p_observed<0
  THEN RAISE EXCEPTION 'BE09_INVALID_RECONCILIATION' USING ERRCODE='22023'; END IF;
  SELECT * INTO v FROM public."MarketplaceVerifiedTransaction"
   WHERE "tenantId"=p_tenant AND "id"=p_transaction FOR UPDATE;
  IF NOT FOUND OR v."currency"<>'RWF' OR v."provider"<>p_provider
  THEN RAISE EXCEPTION 'BE09_RECONCILIATION_TRANSACTION_DENIED' USING ERRCODE='42501'; END IF;
  SELECT * INTO prior FROM public."MarketplaceBE09ReconciliationDecision"
   WHERE "tenantId"=p_tenant AND "provider"=p_provider AND "reference"=p_reference;
  IF FOUND THEN
    IF prior."id"<>p_id OR prior."transactionId"<>p_transaction
       OR prior."expectedAmount"<>v."amount"
       OR prior."observedAmount" IS DISTINCT FROM p_observed
    THEN RAISE EXCEPTION 'BE09_RECONCILIATION_CONFLICT' USING ERRCODE='23505'; END IF;
    RETURN QUERY SELECT 'DUPLICATE'::text,p_id; RETURN;
  END IF;
  -- An observed amount alone is NOT independently verified evidence.
  decided:=CASE WHEN p_observed IS NOT NULL AND p_observed<>v."amount"
          THEN 'MISMATCHED' ELSE 'REVIEW_REQUIRED' END;
  INSERT INTO public."MarketplaceBE09ReconciliationDecision"
   ("id","tenantId","provider","reference","transactionId","currency",
    "expectedAmount","observedAmount","status")
  VALUES (p_id,p_tenant,p_provider,p_reference,p_transaction,'RWF',v."amount",p_observed,decided);
  RETURN QUERY SELECT 'NEW'::text,p_id;
END $fn$;

ALTER FUNCTION public."marketplaceBE09RecordProtectedCaseReview"(text,text,text,text,text,bigint)
 OWNER TO storvex_marketplace_ledger_owner;
ALTER FUNCTION public."marketplaceBE09RecordReconciliationReview"(text,text,text,text,text,bigint)
 OWNER TO storvex_marketplace_ledger_owner;
REVOKE ALL ON FUNCTION public."marketplaceBE09RecordProtectedCaseReview"(text,text,text,text,text,bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION public."marketplaceBE09RecordReconciliationReview"(text,text,text,text,text,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public."marketplaceBE09RecordProtectedCaseReview"(text,text,text,text,text,bigint) TO be08_restricted_executor;
GRANT EXECUTE ON FUNCTION public."marketplaceBE09RecordReconciliationReview"(text,text,text,text,text,bigint) TO be08_restricted_executor;
