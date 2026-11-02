-- BE-07 ISOLATED TEST CONTRACT / REVIEW ONLY. NOT A MIGRATION.
-- No live installation. The runner creates transient roles in its disposable database.
CREATE TABLE public."MarketplaceFlutterwaveQuarantineEvent" (
 "id" bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 "tenantId" text NOT NULL,
 "reference" text NOT NULL,
 "providerTransactionId" text NOT NULL,
 "country" char(2) NOT NULL,
 "currency" char(3) NOT NULL,
 "amount" bigint NOT NULL CHECK("amount">0),
 "createdAt" timestamptz NOT NULL DEFAULT transaction_timestamp(),
 CONSTRAINT "be07_unique_provider_tx" UNIQUE("providerTransactionId"),
 CONSTRAINT "be07_unique_reference" UNIQUE("reference")
);
ALTER TABLE public."MarketplaceFlutterwaveQuarantineEvent" OWNER TO be07_fixture_owner;
ALTER TABLE public."MarketplaceFlutterwaveQuarantineEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceFlutterwaveQuarantineEvent" FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public."MarketplaceFlutterwaveQuarantineEvent" FROM PUBLIC;
GRANT SELECT,INSERT ON public."MarketplaceFlutterwaveQuarantineEvent" TO be07_fixture_owner;
CREATE POLICY be07_owner_select ON public."MarketplaceFlutterwaveQuarantineEvent" FOR SELECT TO be07_fixture_owner USING (true);
CREATE POLICY be07_owner_insert ON public."MarketplaceFlutterwaveQuarantineEvent" FOR INSERT TO be07_fixture_owner WITH CHECK (true);
CREATE FUNCTION public."marketplaceQuarantineFlutterwaveEvent"(
 p_tenant text,p_ref text,p_tx text,p_country text,p_currency text,p_amount bigint
) RETURNS TABLE(disposition text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE inserted_id bigint;
DECLARE exact_id bigint;
BEGIN
 IF p_tenant IS NULL OR p_ref IS NULL OR p_tx IS NULL
    OR p_country IS NULL OR p_currency IS NULL
    OR p_tenant !~ '^[A-Za-z0-9_-]{1,100}$'
    OR p_ref !~ '^[A-Za-z0-9_-]{12,100}$'
    OR p_tx !~ '^[0-9]{1,18}$' OR p_tx::bigint<=0
    OR p_country !~ '^[A-Z]{2}$' OR p_currency !~ '^[A-Z]{3}$'
    OR p_amount IS NULL OR p_amount<=0 THEN
   RAISE EXCEPTION 'BE07_BAD_EVENT';
 END IF;
 -- Lock both unique identities; a conflicting reference with a new transaction
 -- must not race the matching reference from another session.
 PERFORM pg_advisory_xact_lock(hashtextextended('be07:reference:' || p_ref, 0));
 PERFORM pg_advisory_xact_lock(hashtextextended('be07:tx:' || p_tx, 0));
 INSERT INTO public."MarketplaceFlutterwaveQuarantineEvent"
 ("tenantId","reference","providerTransactionId","country","currency","amount")
 VALUES (p_tenant,p_ref,p_tx,p_country,p_currency,p_amount)
 ON CONFLICT DO NOTHING
 RETURNING "id" INTO inserted_id;
 IF inserted_id IS NOT NULL THEN
   RETURN QUERY SELECT 'NEW'::text;
   RETURN;
 END IF;
 -- Exact stored value equality, not a nullable record field-by-field inequality.
 SELECT "id" INTO exact_id
 FROM public."MarketplaceFlutterwaveQuarantineEvent"
 WHERE "tenantId" = p_tenant AND "reference" = p_ref
   AND "providerTransactionId" = p_tx
   AND "country" = p_country AND "currency" = p_currency
   AND "amount" = p_amount
 ;
 IF exact_id IS NULL THEN
   RAISE EXCEPTION 'BE07_EVENT_CONFLICT' USING ERRCODE='23505';
 END IF;
 RETURN QUERY SELECT 'DUPLICATE'::text;
END $fn$;
ALTER FUNCTION public."marketplaceQuarantineFlutterwaveEvent"(text,text,text,text,text,bigint) OWNER TO be07_fixture_owner;
REVOKE ALL ON FUNCTION public."marketplaceQuarantineFlutterwaveEvent"(text,text,text,text,text,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public."marketplaceQuarantineFlutterwaveEvent"(text,text,text,text,text,bigint) TO be07_fixture_executor;
