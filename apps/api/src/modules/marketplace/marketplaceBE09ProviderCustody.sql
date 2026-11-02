-- BE-09 / durable, immutable custody for independently retrieved provider results.
-- Source only. Do not deploy or run in production. Evidence is not posting authority.
-- Prerequisites: original MarketplaceVerifiedTransaction and protected owner roles.
CREATE TABLE public."MarketplaceBE09ProviderOutcomeEvidence" (
  "id" text PRIMARY KEY,
  "tenantId" text NOT NULL,
  "transactionId" text NOT NULL,
  "provider" text NOT NULL CHECK ("provider" = 'FLUTTERWAVE'),
  "providerTransactionId" text NOT NULL,
  "providerRecordId" text NOT NULL,
  "kind" text NOT NULL CHECK ("kind" IN ('REFUND','CHARGEBACK')),
  "outcome" text NOT NULL,
  "amount" bigint NOT NULL CHECK ("amount">0),
  "currency" text NOT NULL CHECK ("currency"='RWF'),
  "payloadSha256" text NOT NULL CHECK ("payloadSha256" ~ '^[0-9a-f]{64}$'),
  "verifiedAt" timestamptz NOT NULL,
  "capturedAt" timestamptz NOT NULL DEFAULT transaction_timestamp(),
  "postingAuthorized" boolean NOT NULL DEFAULT false CHECK ("postingAuthorized" = false),
  CONSTRAINT "BE09_outcome_once" UNIQUE ("provider","kind","providerRecordId","outcome"),
  CONSTRAINT "BE09_outcome_transaction" FOREIGN KEY ("transactionId","tenantId")
    REFERENCES public."MarketplaceVerifiedTransaction"("id","tenantId") ON DELETE RESTRICT
);
CREATE FUNCTION public."marketplaceBE09CustodyAppendOnly"() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 RAISE EXCEPTION 'BE09_CUSTODY_IMMUTABLE' USING ERRCODE='23514';
END $$;
CREATE TRIGGER "BE09_custody_immutable" BEFORE UPDATE OR DELETE
 ON public."MarketplaceBE09ProviderOutcomeEvidence" FOR EACH ROW
 EXECUTE FUNCTION public."marketplaceBE09CustodyAppendOnly"();
ALTER TABLE public."MarketplaceBE09ProviderOutcomeEvidence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceBE09ProviderOutcomeEvidence" FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public."MarketplaceBE09ProviderOutcomeEvidence" FROM PUBLIC;
REVOKE ALL ON FUNCTION public."marketplaceBE09CustodyAppendOnly"() FROM PUBLIC;
-- Intentionally no INSERT, UPDATE, DELETE or EXECUTE grant.
-- Ingestion must be built behind authenticated provider transport and protected role.
