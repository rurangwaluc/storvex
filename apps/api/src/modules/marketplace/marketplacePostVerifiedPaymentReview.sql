-- BE-08 / DISPOSABLE POSTGRES REVIEW CONTRACT. NEVER RUN AGAINST PRODUCTION.
-- The application role receives EXECUTE only; source evidence, approved policy,
-- financial calculation, locked idempotency and ledger writing are DB-authoritative.
-- Fixture represents the BE-08 transaction boundary; production migration remains gated.
CREATE TABLE public."BE08Intent" (
  "id" text PRIMARY KEY, "tenantId" text NOT NULL, "requestId" text NOT NULL,
  "countryCode" text NOT NULL, "currency" text NOT NULL,
  "amount" bigint NOT NULL CHECK ("amount">0),
  "collectionMode" text NOT NULL CHECK ("collectionMode"='PLATFORM_COLLECTED'),
  "status" text NOT NULL CHECK ("status" IN ('PENDING','POSTED'))
);
CREATE TABLE public."BE08Verified" (
  "id" text PRIMARY KEY,"tenantId" text NOT NULL,"intentId" text NOT NULL REFERENCES public."BE08Intent"("id"),
  "provider" text NOT NULL CHECK ("provider"='FLUTTERWAVE'),
  "providerTransactionId" text NOT NULL UNIQUE,"amount" bigint NOT NULL CHECK("amount">0),
  "currency" text NOT NULL,"independentlyVerified" boolean NOT NULL CHECK("independentlyVerified"),
  "status" text NOT NULL CHECK("status"='successful')
);
CREATE TABLE public."BE08Policy" (
  "id" text PRIMARY KEY,"tenantId" text NOT NULL,"countryCode" text NOT NULL,
  "currency" text NOT NULL,"rateBps" int NOT NULL CHECK("rateBps" BETWEEN 0 AND 10000),
  "commissionBase" text NOT NULL CHECK("commissionBase"='GROSS'),
  "providerFee" bigint NOT NULL CHECK("providerFee">=0),
  "approved" boolean NOT NULL CHECK("approved"),
  "active" boolean NOT NULL CHECK("active")
);
CREATE UNIQUE INDEX be08_one_active_policy ON public."BE08Policy"("tenantId","countryCode","currency") WHERE "active";
CREATE TABLE public."BE08Posting" (
  "id" text PRIMARY KEY,"tenantId" text NOT NULL,"verifiedId" text NOT NULL UNIQUE REFERENCES public."BE08Verified"("id"),
  "intentId" text NOT NULL UNIQUE REFERENCES public."BE08Intent"("id"),
  "policyId" text NOT NULL REFERENCES public."BE08Policy"("id"),
  "countryCode" text NOT NULL,"currency" text NOT NULL,
  "gross" bigint NOT NULL CHECK("gross">0), "commission" bigint NOT NULL CHECK("commission">=0),
  "providerFee" bigint NOT NULL CHECK("providerFee">=0),
  "sellerProceeds" bigint NOT NULL CHECK("sellerProceeds">=0),
  CONSTRAINT be08_allocation_balanced CHECK("commission"+"providerFee"+"sellerProceeds"="gross")
);
CREATE TABLE public."BE08Journal" (
 "id" bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,"postingId" text NOT NULL REFERENCES public."BE08Posting"("id"),
 "tenantId" text NOT NULL,"currency" text NOT NULL,"accountCode" text NOT NULL,
 "side" text NOT NULL CHECK("side" IN ('DEBIT','CREDIT')),
 "amount" bigint NOT NULL CHECK("amount">0)
);
CREATE INDEX be08_journal_posting ON public."BE08Journal"("postingId");
-- Roles supplied by disposable-database harness; none of these are application login roles.
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='be08_fixture_owner') THEN CREATE ROLE be08_fixture_owner NOLOGIN; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='be08_fixture_executor') THEN CREATE ROLE be08_fixture_executor NOLOGIN; END IF;
 END $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['BE08Intent','BE08Verified','BE08Policy','BE08Posting','BE08Journal'] LOOP
   EXECUTE format('ALTER TABLE public.%I OWNER TO be08_fixture_owner',t);
   EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',t);
   EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
   EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
   EXECUTE format('CREATE POLICY be08_fixture_owner_access ON public.%I FOR ALL TO be08_fixture_owner USING (true) WITH CHECK (true)',t);
 END LOOP;
END $$;
GRANT SELECT ON public."BE08Intent", public."BE08Verified", public."BE08Policy", public."BE08Posting", public."BE08Journal" TO be08_fixture_owner;
GRANT INSERT ON public."BE08Intent", public."BE08Verified", public."BE08Policy", public."BE08Posting", public."BE08Journal" TO be08_fixture_owner;
GRANT UPDATE("status") ON public."BE08Intent" TO be08_fixture_owner;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO be08_fixture_owner;
CREATE FUNCTION public."marketplacePostVerifiedPaymentReview"(p_tenant text,p_verified text)
RETURNS TABLE(disposition text, ledger_event_id text, journal_lines integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE v record; i record; pol record; existing record;
DECLARE comm bigint; seller bigint; fee bigint; pid text; n integer; deb bigint; cred bigint;
BEGIN
 IF p_tenant IS NULL OR p_tenant !~ '^[A-Za-z0-9_-]{1,100}$'
    OR p_verified IS NULL OR p_verified !~ '^[A-Za-z0-9_-]{1,100}$' THEN
   RAISE EXCEPTION 'BE08_INVALID_ID'; END IF;
 -- Lock on the verified ID, then row locks. Serializes retries and prevents double posting.
 PERFORM pg_advisory_xact_lock(hashtextextended('be08:'||p_verified,0));
 SELECT * INTO v FROM public."BE08Verified" WHERE "id"=p_verified AND "tenantId"=p_tenant;
 IF v."id" IS NULL THEN RAISE EXCEPTION 'BE08_EVIDENCE_DENIED'; END IF;
 SELECT * INTO i FROM public."BE08Intent" WHERE "id"=v."intentId" AND "tenantId"=p_tenant FOR UPDATE;
 IF i."id" IS NULL OR i."amount"<>v."amount" OR i."currency"<>v."currency"
  OR i."collectionMode"<>'PLATFORM_COLLECTED' OR i."status" NOT IN ('PENDING','POSTED')
  OR i."countryCode"<>'RW' OR i."currency"<>'RWF' THEN
   RAISE EXCEPTION 'BE08_INTENT_EVIDENCE_MISMATCH'; END IF;
 SELECT * INTO existing FROM public."BE08Posting" WHERE "verifiedId"=p_verified AND "tenantId"=p_tenant;
 IF existing."id" IS NOT NULL THEN
   IF existing."intentId"<>i."id" OR existing."gross"<>i."amount" OR existing."currency"<>i."currency" THEN
      RAISE EXCEPTION 'BE08_EXISTING_CONFLICT'; END IF;
   SELECT count(*)::integer, coalesce(sum("amount") FILTER (WHERE "side"='DEBIT'),0),
       coalesce(sum("amount") FILTER (WHERE "side"='CREDIT'),0)
       INTO n,deb,cred FROM public."BE08Journal" WHERE "postingId"=existing."id";
   IF n<2 OR deb<>cred OR deb<>existing."gross" THEN RAISE EXCEPTION 'BE08_EXISTING_UNBALANCED'; END IF;
   RETURN QUERY SELECT 'DUPLICATE'::text,existing."id",n;
   RETURN;
 END IF;
 IF i."status"<>'PENDING' THEN RAISE EXCEPTION 'BE08_ALREADY_POSTED_WITHOUT_EVIDENCE'; END IF;
 -- A locked, approved policy is read inside the same transaction; never from request payload.
 SELECT * INTO pol FROM public."BE08Policy"
 WHERE "tenantId"=p_tenant AND "countryCode"=i."countryCode" AND "currency"=i."currency"
 AND "active" AND "approved";
 IF pol."id" IS NULL THEN RAISE EXCEPTION 'BE08_POLICY_UNAPPROVED'; END IF;
 fee:=pol."providerFee";
 -- Exact integer half-up basis point arithmetic. Check numeric range before cast.
 IF ((i."amount"::numeric*pol."rateBps"+5000)/10000)::numeric>9223372036854775807 THEN
    RAISE EXCEPTION 'BE08_OVERFLOW'; END IF;
 comm:=floor((i."amount"::numeric*pol."rateBps"+5000)/10000)::bigint;
 IF comm>i."amount" OR fee>i."amount"-comm THEN RAISE EXCEPTION 'BE08_ALLOCATION_EXCEEDS_GROSS'; END IF;
 seller:=i."amount"-comm-fee;
 pid:='be08_'||p_verified;
 INSERT INTO public."BE08Posting"("id","tenantId","verifiedId","intentId","policyId","countryCode","currency","gross","commission","providerFee","sellerProceeds")
 VALUES(pid,p_tenant,p_verified,i."id",pol."id",i."countryCode",i."currency",i."amount",comm,fee,seller);
 INSERT INTO public."BE08Journal"("postingId","tenantId","currency","accountCode","side","amount")
 VALUES(pid,p_tenant,i."currency",'PROCESSOR_RECEIVABLE','DEBIT',i."amount");
 IF seller>0 THEN INSERT INTO public."BE08Journal"("postingId","tenantId","currency","accountCode","side","amount") VALUES(pid,p_tenant,i."currency",'SELLER_PAYABLE_PENDING','CREDIT',seller); END IF;
 IF comm>0 THEN INSERT INTO public."BE08Journal"("postingId","tenantId","currency","accountCode","side","amount") VALUES(pid,p_tenant,i."currency",'PLATFORM_COMMISSION_PENDING','CREDIT',comm); END IF;
 IF fee>0 THEN INSERT INTO public."BE08Journal"("postingId","tenantId","currency","accountCode","side","amount") VALUES(pid,p_tenant,i."currency",'PROVIDER_FEE_CLEARING','CREDIT',fee); END IF;
 UPDATE public."BE08Intent" SET "status"='POSTED' WHERE "id"=i."id" AND "status"='PENDING';
 IF NOT FOUND THEN RAISE EXCEPTION 'BE08_POSTING_STATE_RACE'; END IF;
 SELECT count(*)::integer,coalesce(sum("amount") FILTER(WHERE "side"='DEBIT'),0),
        coalesce(sum("amount") FILTER(WHERE "side"='CREDIT'),0)
 INTO n,deb,cred FROM public."BE08Journal" WHERE "postingId"=pid;
 IF n<2 OR deb<>cred OR deb<>i."amount" THEN RAISE EXCEPTION 'BE08_UNBALANCED_JOURNAL'; END IF;
 RETURN QUERY SELECT 'NEW'::text,pid,n;
END $fn$;
ALTER FUNCTION public."marketplacePostVerifiedPaymentReview"(text,text) OWNER TO be08_fixture_owner;
REVOKE ALL ON FUNCTION public."marketplacePostVerifiedPaymentReview"(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public."marketplacePostVerifiedPaymentReview"(text,text) TO be08_fixture_executor;
-- No grants to application/production accounts, no route mounting, no live migration.
