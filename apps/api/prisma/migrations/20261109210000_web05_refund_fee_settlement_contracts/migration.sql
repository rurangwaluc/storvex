-- STORVEX WEB-05: additive evidence + ledger-link contracts, local only.
-- No provider call, no evidence ingestion grants, no posting, no release.
-- Original refund/settlement statuses are NOT independent evidence.
DO $pre$
DECLARE n text;
BEGIN
 IF current_database() <> 'storvex_local' THEN RAISE EXCEPTION 'WEB05_LOCAL_ONLY'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='storvex_web05_evidence_owner' AND NOT rolcanlogin AND NOT rolbypassrls AND NOT rolsuper) THEN
   RAISE EXCEPTION 'WEB05_RESTRICTED_READER_MISSING'; END IF;
 IF to_regprocedure('public."marketplaceWeb05ClassifyOrderEvidence"(text,text)') IS NULL THEN RAISE EXCEPTION 'WEB05_EVIDENCE_CLASSIFIER_MISSING'; END IF;
 IF to_regprocedure('public."marketplacePostVerifiedPaymentRealSchemaDraft"(text,text)') IS NULL THEN RAISE EXCEPTION 'WEB05_POSTING_BOUNDARY_MISSING'; END IF;
 FOREACH n IN ARRAY ARRAY['MarketplaceRefund','MarketplaceSettlement','MarketplaceVerifiedTransaction',
   'MarketplaceLedgerEvent','MarketplaceWeb05TransferCustody','MarketplaceWeb05PaymentReceiptCustody'] LOOP
  IF to_regclass(format('public.%I',n)) IS NULL THEN RAISE EXCEPTION 'WEB05_MISSING_TABLE: %',n; END IF;
 END LOOP;
 FOREACH n IN ARRAY ARRAY['MarketplaceWeb05RefundCustody','MarketplaceWeb05ProviderFeeCustody',
   'MarketplaceWeb05RefundReversalLink','MarketplaceWeb05ProviderFeeJournalLink',
   'MarketplaceWeb05SettlementJournalLink'] LOOP
  IF to_regclass(format('public.%I',n)) IS NOT NULL THEN RAISE EXCEPTION 'WEB05_CONTRACT_ALREADY_EXISTS: %',n; END IF;
 END LOOP;
 IF EXISTS (SELECT 1 FROM public."_prisma_migrations" WHERE migration_name='20261109210000_web05_refund_fee_settlement_contracts') THEN
    RAISE EXCEPTION 'WEB05_MIGRATION_ALREADY_EXISTS'; END IF;
END $pre$;

-- Verified refund is defined by provider-requery custody, not refund.status.
CREATE TABLE public."MarketplaceWeb05RefundCustody" (
 "id" text PRIMARY KEY,
 "tenantId" text NOT NULL,
 "transactionId" text NOT NULL,
 "refundId" text NOT NULL REFERENCES public."MarketplaceRefund"("id") ON DELETE RESTRICT,
 "provider" text NOT NULL CHECK ("provider"='FLUTTERWAVE'),
 "providerRefundId" text NOT NULL CHECK (length("providerRefundId") BETWEEN 1 AND 256),
 "providerStatus" text NOT NULL CHECK ("providerStatus"='SUCCEEDED'),
 "currency" text NOT NULL CHECK ("currency"='RWF'),
 "amount" bigint NOT NULL CHECK ("amount">0),
 "verificationMethod" text NOT NULL CHECK ("verificationMethod"='PROVIDER_REQUERY'),
 "payloadSha256" text NOT NULL CHECK ("payloadSha256" ~ '^[0-9a-f]{64}$'),
 "verifiedAt" timestamptz NOT NULL,
 "capturedAt" timestamptz NOT NULL DEFAULT transaction_timestamp(),
 "releaseAuthorized" boolean NOT NULL DEFAULT false CHECK ("releaseAuthorized"=false),
 CONSTRAINT "web05_refund_parent_tenant" FOREIGN KEY ("transactionId","tenantId")
   REFERENCES public."MarketplaceVerifiedTransaction"("id","tenantId") ON DELETE RESTRICT,
 CONSTRAINT "web05_refund_custody_once" UNIQUE ("tenantId","refundId"),
 CONSTRAINT "web05_refund_provider_once" UNIQUE ("provider","providerRefundId"),
 CONSTRAINT "web05_refund_custody_compound" UNIQUE ("id","tenantId")
);

-- Evidence includes explicit ZERO fee attested by provider; missing row != zero.
CREATE TABLE public."MarketplaceWeb05ProviderFeeCustody" (
 "id" text PRIMARY KEY,
 "tenantId" text NOT NULL,
 "transactionId" text NOT NULL,
 "provider" text NOT NULL CHECK ("provider"='FLUTTERWAVE'),
 "providerTransactionId" text NOT NULL CHECK (length("providerTransactionId") BETWEEN 1 AND 256),
 "currency" text NOT NULL CHECK ("currency"='RWF'),
 "feeAmount" bigint NOT NULL CHECK ("feeAmount">=0),
 "feeBearer" text NOT NULL CHECK ("feeBearer" IN ('SELLER','PLATFORM')),
 "verificationMethod" text NOT NULL CHECK ("verificationMethod"='PROVIDER_REQUERY'),
 "payloadSha256" text NOT NULL CHECK ("payloadSha256" ~ '^[0-9a-f]{64}$'),
 "verifiedAt" timestamptz NOT NULL,
 "capturedAt" timestamptz NOT NULL DEFAULT transaction_timestamp(),
 "releaseAuthorized" boolean NOT NULL DEFAULT false CHECK ("releaseAuthorized"=false),
 CONSTRAINT "web05_fee_tx_tenant" FOREIGN KEY ("transactionId","tenantId")
   REFERENCES public."MarketplaceVerifiedTransaction"("id","tenantId") ON DELETE RESTRICT,
 CONSTRAINT "web05_fee_one_per_tx" UNIQUE ("tenantId","transactionId"),
 CONSTRAINT "web05_fee_custody_compound" UNIQUE ("id","tenantId")
);

-- Immutable ledger associations are evidence indexes, NOT posting permission.
-- Exact debit/credit totals must be independently checked before release.
CREATE TABLE public."MarketplaceWeb05RefundReversalLink" (
 "id" text PRIMARY KEY,
 "tenantId" text NOT NULL,
 "refundCustodyId" text NOT NULL,
 "ledgerEventId" text NOT NULL,
 "createdAt" timestamptz NOT NULL DEFAULT transaction_timestamp(),
 CONSTRAINT "web05_refund_link_custody" FOREIGN KEY ("refundCustodyId","tenantId")
  REFERENCES public."MarketplaceWeb05RefundCustody"("id","tenantId") ON DELETE RESTRICT,
 CONSTRAINT "web05_refund_link_ledger" FOREIGN KEY ("ledgerEventId","tenantId")
  REFERENCES public."MarketplaceLedgerEvent"("id","tenantId") ON DELETE RESTRICT,
 CONSTRAINT "web05_refund_link_once" UNIQUE ("tenantId","refundCustodyId"),
 CONSTRAINT "web05_refund_event_once" UNIQUE ("tenantId","ledgerEventId")
);
CREATE TABLE public."MarketplaceWeb05ProviderFeeJournalLink" (
 "id" text PRIMARY KEY,
 "tenantId" text NOT NULL,
 "feeCustodyId" text NOT NULL,
 "ledgerEventId" text NOT NULL,
 "createdAt" timestamptz NOT NULL DEFAULT transaction_timestamp(),
 CONSTRAINT "web05_fee_link_custody" FOREIGN KEY ("feeCustodyId","tenantId")
  REFERENCES public."MarketplaceWeb05ProviderFeeCustody"("id","tenantId") ON DELETE RESTRICT,
 CONSTRAINT "web05_fee_link_ledger" FOREIGN KEY ("ledgerEventId","tenantId")
  REFERENCES public."MarketplaceLedgerEvent"("id","tenantId") ON DELETE RESTRICT,
 CONSTRAINT "web05_fee_link_once" UNIQUE ("tenantId","feeCustodyId"),
 CONSTRAINT "web05_fee_event_once" UNIQUE ("tenantId","ledgerEventId")
);
CREATE TABLE public."MarketplaceWeb05SettlementJournalLink" (
 "id" text PRIMARY KEY,
 "tenantId" text NOT NULL,
 "settlementId" text NOT NULL,
 "transferCustodyId" text NOT NULL REFERENCES public."MarketplaceWeb05TransferCustody"("id") ON DELETE RESTRICT,
 "ledgerEventId" text NOT NULL,
 "createdAt" timestamptz NOT NULL DEFAULT transaction_timestamp(),
 CONSTRAINT "web05_settlement_link_parent" FOREIGN KEY ("settlementId","tenantId")
  REFERENCES public."MarketplaceSettlement"("id","tenantId") ON DELETE RESTRICT,
 CONSTRAINT "web05_settlement_link_ledger" FOREIGN KEY ("ledgerEventId","tenantId")
  REFERENCES public."MarketplaceLedgerEvent"("id","tenantId") ON DELETE RESTRICT,
 CONSTRAINT "web05_settlement_link_once" UNIQUE ("tenantId","settlementId"),
 CONSTRAINT "web05_settlement_event_once" UNIQUE ("tenantId","ledgerEventId"),
 CONSTRAINT "web05_settlement_transfer_once" UNIQUE ("tenantId","transferCustodyId")
);

-- On INSERT, enforce relationships that cannot be expressed by existing
-- composite FKs; administrative insert is NOT provider attestation.
CREATE FUNCTION public."marketplaceWeb05ContractLinkIntegrity"() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $integrity$
BEGIN
 IF TG_TABLE_NAME='MarketplaceWeb05RefundCustody' THEN
  IF NOT EXISTS (SELECT 1 FROM public."MarketplaceRefund" r
    WHERE r.id=NEW."refundId" AND r."tenantId"=NEW."tenantId"
      AND r."transactionId"=NEW."transactionId"
      AND r.currency=NEW.currency AND r.amount=NEW.amount
      AND r.status='SUCCEEDED' AND r."providerRefundId"=NEW."providerRefundId"
      AND r."completedAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'WEB05_REFUND_SOURCE_MISMATCH' USING ERRCODE='23514'; END IF;
 ELSIF TG_TABLE_NAME='MarketplaceWeb05ProviderFeeCustody' THEN
  IF NOT EXISTS (SELECT 1 FROM public."MarketplaceVerifiedTransaction" t
    WHERE t.id=NEW."transactionId" AND t."tenantId"=NEW."tenantId"
      AND t.provider=NEW.provider AND t."providerTransactionId"=NEW."providerTransactionId"
      AND t.currency=NEW.currency AND NEW."feeAmount"<=t.amount) THEN
    RAISE EXCEPTION 'WEB05_FEE_SOURCE_MISMATCH' USING ERRCODE='23514'; END IF;
 ELSIF TG_TABLE_NAME='MarketplaceWeb05SettlementJournalLink' THEN
  IF NOT EXISTS (SELECT 1 FROM public."MarketplaceWeb05TransferCustody" c
    JOIN public."MarketplaceSettlement" s ON s.id=NEW."settlementId" AND s."tenantId"=NEW."tenantId"
    WHERE c.id=NEW."transferCustodyId" AND c."tenantId"=NEW."tenantId"
     AND c."settlementId"=s.id AND c.currency=s.currency AND c.amount=s.amount
     AND c."providerTransferId"=s."providerTransferId"
     AND c."providerStatus"='COMPLETED' AND s.status='COMPLETED') THEN
    RAISE EXCEPTION 'WEB05_SETTLEMENT_CUSTODY_MISMATCH' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $integrity$;

-- Immutable records; never UPDATE to revise a provider claim.
CREATE FUNCTION public."marketplaceWeb05ContractRejectMutation"() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $immutable$
BEGIN
 RAISE EXCEPTION 'WEB05_ACCOUNTING_CONTRACT_IMMUTABLE' USING ERRCODE='23514';
END $immutable$;
DO $lock$
DECLARE n text;
BEGIN
 FOREACH n IN ARRAY ARRAY['MarketplaceWeb05RefundCustody','MarketplaceWeb05ProviderFeeCustody',
  'MarketplaceWeb05RefundReversalLink','MarketplaceWeb05ProviderFeeJournalLink',
  'MarketplaceWeb05SettlementJournalLink'] LOOP
  EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public."marketplaceWeb05ContractRejectMutation"()', 'web05_accounting_immutable',n);
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',n);
  EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',n);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',n);
 END LOOP;
END $lock$;
CREATE TRIGGER web05_refund_source_scope BEFORE INSERT ON public."MarketplaceWeb05RefundCustody"
 FOR EACH ROW EXECUTE FUNCTION public."marketplaceWeb05ContractLinkIntegrity"();
CREATE TRIGGER web05_fee_source_scope BEFORE INSERT ON public."MarketplaceWeb05ProviderFeeCustody"
 FOR EACH ROW EXECUTE FUNCTION public."marketplaceWeb05ContractLinkIntegrity"();
CREATE TRIGGER web05_settlement_transfer_scope BEFORE INSERT ON public."MarketplaceWeb05SettlementJournalLink"
 FOR EACH ROW EXECUTE FUNCTION public."marketplaceWeb05ContractLinkIntegrity"();
REVOKE ALL ON FUNCTION public."marketplaceWeb05ContractLinkIntegrity"() FROM PUBLIC;
REVOKE ALL ON FUNCTION public."marketplaceWeb05ContractRejectMutation"() FROM PUBLIC;

-- No policies, no writer/reader grants: even restricted function-owner roles
-- cannot read or insert these records until independently accepted.
DO $verify$
DECLARE n text;
BEGIN
 FOREACH n IN ARRAY ARRAY['MarketplaceWeb05RefundCustody','MarketplaceWeb05ProviderFeeCustody',
  'MarketplaceWeb05RefundReversalLink','MarketplaceWeb05ProviderFeeJournalLink',
  'MarketplaceWeb05SettlementJournalLink'] LOOP
   IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace ns
       ON ns.oid=c.relnamespace WHERE ns.nspname='public' AND c.relname=n
       AND c.relrowsecurity AND c.relforcerowsecurity) THEN
    RAISE EXCEPTION 'WEB05_FORCE_RLS_NOT_INSTALLED: %',n; END IF;
   IF EXISTS(SELECT 1 FROM pg_catalog.pg_policies p WHERE p.schemaname='public' AND p.tablename=n) THEN
    RAISE EXCEPTION 'WEB05_UNEXPECTED_ACCESS_POLICY: %',n; END IF;
   IF has_table_privilege('storvex_web05_evidence_owner',format('public.%I',n),'SELECT') THEN
    RAISE EXCEPTION 'WEB05_READER_UNEXPECTEDLY_GRANTED: %',n; END IF;
 END LOOP;
 RAISE NOTICE 'PASS: 5 immutable, forced-RLS custody/link tables installed with no runtime grants';
END $verify$;
