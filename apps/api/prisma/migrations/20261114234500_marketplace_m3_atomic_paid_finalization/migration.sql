-- STORVEX M3 corrective financial integration.
-- Isolated PostgreSQL acceptance only. No provider, payout or deployment activation.
-- Additive functions preserve the shared WEB-05 PAYMENT/TRANSFER completion ABI.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

DO $pre$
BEGIN
  IF current_user<>'postgres' THEN
    RAISE EXCEPTION 'M3_ATOMIC_FINALIZATION_ADMIN_REQUIRED';
  END IF;
  IF current_database() !~ '^storvex_m3_accept_[0-9_]+$' THEN
    RAISE EXCEPTION 'M3_ISOLATED_ACCEPTANCE_DB_REQUIRED';
  END IF;
  IF to_regprocedure('public."marketplacePostVerifiedPaymentRealSchemaDraft"(text,text)') IS NULL OR
     to_regprocedure('public."marketplaceWeb05CompleteVerification"(text,text)') IS NULL OR
     to_regclass('public."MarketplacePaymentIntent"') IS NULL OR
     to_regclass('public."MarketplaceLedgerEvent"') IS NULL OR
     to_regclass('public."MarketplaceLedgerEntry"') IS NULL THEN
    RAISE EXCEPTION 'M3_ATOMIC_FINALIZATION_PREREQUISITES_MISSING';
  END IF;
  IF to_regprocedure('public."marketplaceFinalizeVerifiedPaymentM3"(text,text)') IS NOT NULL OR
     to_regprocedure('public."marketplaceM3CompleteAttemptVerification"(text,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'M3_ATOMIC_FINALIZATION_ALREADY_INSTALLED';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='storvex_marketplace_ledger_owner'
       AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls) OR
     NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='storvex_marketplace_financial_executor'
       AND rolcanlogin AND NOT rolsuper AND NOT rolbypassrls) THEN
    RAISE EXCEPTION 'M3_RESTRICTED_FINANCIAL_ROLES_REQUIRED';
  END IF;
END $pre$;

-- The existing BE08 poster remains byte-for-byte untouched. This additive
-- restricted function makes ledger posting and PROCESSING -> PAID one atomic
-- operation. A PAID replay revalidates the exact existing journal instead of
-- invoking the poster again or creating another event.
CREATE FUNCTION public."marketplaceFinalizeVerifiedPaymentM3"(
  p_tenant text,p_verified text
) RETURNS TABLE(
  disposition text,
  ledger_event_id text,
  journal_lines integer,
  payment_intent_status text
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp
AS $body$
DECLARE
  v record; i record; posted record; prior record; fee_policy record;
  snapshot jsonb; fee_text text; settlement_text text;
  provider_fee bigint; provider_settlement bigint; commission bigint; seller bigint;
  entries integer; debits numeric; credits numeric; mismatches integer;
BEGIN
  IF p_tenant IS NULL OR p_tenant !~ '^[A-Za-z0-9_-]{1,100}$' OR
     p_verified IS NULL OR p_verified !~ '^[A-Za-z0-9_-]{1,100}$' THEN
    RAISE EXCEPTION 'M3_FINALIZE_INVALID_ID' USING ERRCODE='22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('m3:finalize:'||p_verified,0));
  SELECT * INTO v FROM public."MarketplaceVerifiedTransaction"
    WHERE id=p_verified AND "tenantId"=p_tenant FOR UPDATE;
  IF NOT FOUND OR v.provider<>'FLUTTERWAVE' OR v."verifiedAt" IS NULL OR
     v.amount<=0 OR v.currency<>'RWF' OR v."commissionSnapshot" IS NULL OR
     v.evidence IS NULL OR jsonb_typeof(v.evidence::jsonb)<>'object' OR
     v.evidence::jsonb->>'evidenceSource'<>'FLUTTERWAVE_V3_AUTHENTICATED_GET' OR
     v.evidence::jsonb->>'providerPaymentVerified'<>'true' OR
     v.evidence::jsonb->>'providerFeeVerified'<>'true' OR
     v.evidence::jsonb->>'feeBearer'<>'SELLER' OR
     v.evidence::jsonb->>'providerTransactionId' IS DISTINCT FROM v."providerTransactionId" OR
     v.evidence::jsonb->>'amount' IS DISTINCT FROM v.amount::text OR
     v.evidence::jsonb->>'currency'<>'RWF' THEN
    RAISE EXCEPTION 'M3_FINALIZE_TRUSTED_EVIDENCE_REQUIRED' USING ERRCODE='42501';
  END IF;

  SELECT * INTO i FROM public."MarketplacePaymentIntent"
    WHERE id=v."intentId" AND "tenantId"=p_tenant FOR UPDATE;
  IF NOT FOUND OR i.amount IS DISTINCT FROM v.amount OR i.currency<>'RWF' OR
     i."countryCode"<>'RW' OR i."commissionRateBps" IS DISTINCT FROM 300 OR
     i."commissionBaseKind"<>'ITEM_SUBTOTAL' OR i."commissionApprovedAt" IS NULL OR
     i."commissionPolicyId" IS NULL OR i."commissionBaseAmount" IS NULL OR
     i."commissionBaseAmount"<0 OR i."commissionBaseAmount">i.amount OR
     i.status NOT IN ('PROCESSING','PAID') THEN
    RAISE EXCEPTION 'M3_FINALIZE_INTENT_NOT_ELIGIBLE' USING ERRCODE='42501';
  END IF;

  fee_text:=v.evidence::jsonb->>'providerFeeAmount';
  settlement_text:=v.evidence::jsonb->>'providerSettlementAmount';
  IF coalesce(fee_text,'') !~ '^(0|[1-9][0-9]*)$' OR
     coalesce(settlement_text,'') !~ '^(0|[1-9][0-9]*)$' OR
     length(fee_text)>19 OR length(settlement_text)>19 THEN
    RAISE EXCEPTION 'M3_FINALIZE_FEE_MALFORMED' USING ERRCODE='22023';
  END IF;
  provider_fee:=fee_text::bigint;
  provider_settlement:=settlement_text::bigint;
  IF provider_fee+provider_settlement<>v.amount THEN
    RAISE EXCEPTION 'M3_FINALIZE_PROVIDER_AMOUNT_MISMATCH' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public."MarketplaceWeb05PaymentReceiptCustody" c
    WHERE c."tenantId"=p_tenant AND c."transactionId"=v.id
      AND c.provider='FLUTTERWAVE'
      AND c."providerTransactionId"=v."providerTransactionId"
      AND c.currency='RWF' AND c.amount=v.amount
      AND c."verificationMethod"='PROVIDER_REQUERY'
      AND c."releaseAuthorized"=false AND c."verifiedAt" IS NOT NULL
      AND c."payloadSha256" ~ '^[0-9a-f]{64}$') THEN
    RAISE EXCEPTION 'M3_FINALIZE_CUSTODY_REQUIRED' USING ERRCODE='42501';
  END IF;

  IF i.status='PROCESSING' THEN
    SELECT * INTO STRICT posted
      FROM public."marketplacePostVerifiedPaymentRealSchemaDraft"(p_tenant,p_verified);
    IF posted.disposition NOT IN ('NEW','DUPLICATE') OR posted.journal_lines<2 THEN
      RAISE EXCEPTION 'M3_FINALIZE_POSTING_INVALID';
    END IF;
    UPDATE public."MarketplacePaymentIntent"
      SET status='PAID',"updatedAt"=transaction_timestamp()
      WHERE id=i.id AND "tenantId"=p_tenant AND status='PROCESSING'
        AND EXISTS(SELECT 1 FROM public."MarketplaceLedgerEvent" e
          WHERE e.id=posted.ledger_event_id AND e."tenantId"=p_tenant
            AND e."verifiedTransactionId"=p_verified
            AND e.status='POSTED' AND e."postedAt" IS NOT NULL)
      RETURNING status INTO payment_intent_status;
    IF payment_intent_status IS DISTINCT FROM 'PAID' THEN
      RAISE EXCEPTION 'M3_FINALIZE_PAID_TRANSITION_FAILED';
    END IF;
    disposition:=posted.disposition;
    ledger_event_id:=posted.ledger_event_id;
    journal_lines:=posted.journal_lines;
    RETURN NEXT;
    RETURN;
  END IF;

  -- PAID replay: prove the exact immutable 3% seller-fee allocation again.
  SELECT * INTO prior FROM public."MarketplaceLedgerEvent" e
    WHERE e."tenantId"=p_tenant AND e."verifiedTransactionId"=p_verified;
  IF NOT FOUND OR prior.status<>'POSTED' OR prior."postedAt" IS NULL OR
     prior."requestId" IS DISTINCT FROM i."requestId" OR prior.currency<>'RWF' OR
     prior."countryCode"<>'RW' OR prior."eventType"<>'PLATFORM_PAYMENT_ALLOCATION' THEN
    RAISE EXCEPTION 'M3_FINALIZE_REPLAY_LEDGER_REQUIRED' USING ERRCODE='42501';
  END IF;
  SELECT * INTO fee_policy FROM public."MarketplaceWeb05SellerFeePolicy" p
    WHERE p.id=prior."sourceSnapshot"::jsonb->>'feePolicyId'
      AND p."tenantId"=p_tenant AND p."commissionPolicyId"=i."commissionPolicyId"
      AND p.provider='FLUTTERWAVE' AND p."countryCode"='RW' AND p.currency='RWF'
      AND p."feeBearer"='SELLER' AND p."commissionRateBps"=300
      AND p."feeMeasurement"='VERIFIED_PROVIDER_ACTUAL'
      AND p."approvalStatus"='APPROVED' AND p."approvedAt" IS NOT NULL
      AND p."approvedByPlatformUserId" IS NOT NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'M3_FINALIZE_REPLAY_FEE_POLICY_REQUIRED' USING ERRCODE='42501';
  END IF;
  snapshot:=jsonb_build_object(
    'policyId',i."commissionPolicyId",'baseAmount',i."commissionBaseAmount"::text,
    'rateBps',300,'baseKind','ITEM_SUBTOTAL',
    'approvedAt',to_char(i."commissionApprovedAt",'YYYY-MM-DD"T"HH24:MI:SS.MS'),
    'feePolicyId',fee_policy.id,'feeBearer','SELLER',
    'providerFeeAmount',provider_fee::text,
    'providerSettlementAmount',provider_settlement::text,
    'providerTransactionId',v."providerTransactionId");
  IF v."commissionSnapshot"::jsonb IS DISTINCT FROM
       (snapshot-'feePolicyId'-'feeBearer'-'providerFeeAmount'-'providerSettlementAmount'-'providerTransactionId') OR
     prior."sourceSnapshot"::jsonb IS DISTINCT FROM snapshot THEN
    RAISE EXCEPTION 'M3_FINALIZE_REPLAY_SNAPSHOT_MISMATCH' USING ERRCODE='42501';
  END IF;
  commission:=trunc((i."commissionBaseAmount"::numeric*300+5000)/10000)::bigint;
  seller:=v.amount-commission-provider_fee;
  IF seller<0 THEN RAISE EXCEPTION 'M3_FINALIZE_REPLAY_ALLOCATION_INVALID'; END IF;
  SELECT count(*)::integer,
    coalesce(sum(amount) FILTER(WHERE side='DEBIT'),0),
    coalesce(sum(amount) FILTER(WHERE side='CREDIT'),0),
    count(*) FILTER(WHERE NOT (
      ("accountCode"='PROCESSOR_RECEIVABLE' AND side='DEBIT' AND amount=provider_settlement) OR
      ("accountCode"='SELLER_PAYABLE_PENDING' AND side='CREDIT' AND amount=seller AND seller>0) OR
      ("accountCode"='PLATFORM_COMMISSION_PENDING' AND side='CREDIT' AND amount=commission AND commission>0)))
  INTO entries,debits,credits,mismatches
  FROM public."MarketplaceLedgerEntry"
  WHERE "tenantId"=p_tenant AND "eventId"=prior.id;
  IF entries<>(1+(seller>0)::integer+(commission>0)::integer) OR mismatches<>0 OR
     debits<>credits OR debits<>provider_settlement THEN
    RAISE EXCEPTION 'M3_FINALIZE_REPLAY_JOURNAL_INVALID' USING ERRCODE='42501';
  END IF;
  disposition:='DUPLICATE';
  ledger_event_id:=prior.id;
  journal_lines:=entries;
  payment_intent_status:='PAID';
  RETURN NEXT;
END $body$;

ALTER FUNCTION public."marketplaceFinalizeVerifiedPaymentM3"(text,text)
  OWNER TO storvex_marketplace_ledger_owner;
REVOKE ALL ON FUNCTION public."marketplaceFinalizeVerifiedPaymentM3"(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public."marketplaceFinalizeVerifiedPaymentM3"(text,text)
  TO storvex_marketplace_financial_executor;

-- M3 pending-attempt ACK is intentionally separate from the legacy WEB-05 ACK.
GRANT SELECT ON public."MarketplaceLedgerEntry" TO storvex_web05_queue_owner;
DO $policy$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname='MarketplaceLedgerEntry' AND c.relrowsecurity) THEN
    CREATE POLICY m3_financial_queue_entry_read ON public."MarketplaceLedgerEntry"
      FOR SELECT TO storvex_web05_queue_owner USING (true);
  END IF;
END $policy$;

CREATE FUNCTION public."marketplaceM3CompleteAttemptVerification"(
  p_job text,p_token text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp
AS $body$
DECLARE matched integer;
BEGIN
  IF p_job IS NULL OR p_job !~ '^[a-f0-9-]{36}$' OR
     p_token IS NULL OR p_token !~ '^[a-f0-9]{32}$' THEN RETURN false; END IF;
  UPDATE public."MarketplaceWeb05VerificationTask" q
    SET state='DONE',"leaseToken"=NULL,"leaseUntil"=NULL,"updatedAt"=clock_timestamp()
    WHERE q.id=p_job::uuid AND q.kind='PAYMENT' AND q.state='LEASED'
      AND q."leaseToken"=p_token AND q."leaseUntil">clock_timestamp()
      AND EXISTS(
        SELECT 1 FROM public."MarketplacePaymentAttempt" a
        JOIN public."MarketplacePaymentIntent" i
          ON i.id=a."intentId" AND i."tenantId"=a."tenantId"
        JOIN public."MarketplaceVerifiedTransaction" v
          ON v."attemptId"=a.id AND v."intentId"=i.id AND v."tenantId"=i."tenantId"
        JOIN public."MarketplaceWeb05PaymentReceiptCustody" c
          ON c."transactionId"=v.id AND c."tenantId"=v."tenantId"
        JOIN public."MarketplaceLedgerEvent" e
          ON e."verifiedTransactionId"=v.id AND e."tenantId"=v."tenantId"
        WHERE a.id=q."recordId" AND a."tenantId"=q."tenantId"
          AND a.status='VERIFIED' AND i.status='PAID'
          AND c."providerTransactionId"=v."providerTransactionId"
          AND c."verificationMethod"='PROVIDER_REQUERY' AND c."releaseAuthorized"=false
          AND e.status='POSTED' AND e."postedAt" IS NOT NULL
          AND (SELECT count(*) FROM public."MarketplaceLedgerEntry" le
               WHERE le."tenantId"=e."tenantId" AND le."eventId"=e.id)>=2
          AND (SELECT coalesce(sum(le.amount) FILTER(WHERE le.side='DEBIT'),0)
               FROM public."MarketplaceLedgerEntry" le
               WHERE le."tenantId"=e."tenantId" AND le."eventId"=e.id)=
              (SELECT coalesce(sum(le.amount) FILTER(WHERE le.side='CREDIT'),0)
               FROM public."MarketplaceLedgerEntry" le
               WHERE le."tenantId"=e."tenantId" AND le."eventId"=e.id));
  GET DIAGNOSTICS matched=ROW_COUNT;
  RETURN matched=1;
END $body$;
ALTER FUNCTION public."marketplaceM3CompleteAttemptVerification"(text,text)
  OWNER TO storvex_web05_queue_owner;
REVOKE ALL ON FUNCTION public."marketplaceM3CompleteAttemptVerification"(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public."marketplaceM3CompleteAttemptVerification"(text,text)
  TO storvex_web05_custody_runtime;

DO $accept$
BEGIN
  IF has_function_privilege('storvex_user',
       'public."marketplaceFinalizeVerifiedPaymentM3"(text,text)','EXECUTE') OR
     has_function_privilege('storvex_user',
       'public."marketplaceM3CompleteAttemptVerification"(text,text)','EXECUTE') OR
     NOT has_function_privilege('storvex_marketplace_financial_executor',
       'public."marketplaceFinalizeVerifiedPaymentM3"(text,text)','EXECUTE') OR
     has_table_privilege('storvex_marketplace_financial_executor',
       'public."MarketplaceLedgerEvent"','INSERT') THEN
    RAISE EXCEPTION 'M3_ATOMIC_FINALIZATION_PRIVILEGE_INVALID';
  END IF;
END $accept$;
COMMIT;
