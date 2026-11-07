-- Executed only in offline private WEB-03 integration PostgreSQL cluster.
-- App fixtures and schema are rolled back automatically in one transaction.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout='45s';
SET LOCAL lock_timeout='3s';
DO $safety$
BEGIN
 IF to_regclass('public."MarketplaceDisputeCase"') IS NOT NULL
    OR to_regclass('public."MarketplaceDisputeEvent"') IS NOT NULL THEN
   RAISE EXCEPTION 'STOP: Existing dispute schema found; would not overwrite';
 END IF;
END;
$safety$;
-- Create a scoped BYPASSRLS role exclusively inside this isolated transaction.
CREATE ROLE storvex_web04_temporary_function_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT BYPASSRLS;
\i apps/api/prisma/review-proposals/marketplace-web04-dispute-progress-review.sql
\i apps/api/prisma/review-proposals/marketplace-web04-dispute-lifecycle-review.sql
GRANT USAGE ON SCHEMA public TO storvex_web04_temporary_function_owner;
GRANT SELECT ON public."MarketplaceRequest",public."MarketplaceDisputeCase" TO storvex_web04_temporary_function_owner;
GRANT INSERT ON public."MarketplaceDisputeCase",public."MarketplaceDisputeEvent" TO storvex_web04_temporary_function_owner;
ALTER FUNCTION public."marketplaceBuyerOpenDispute"(text,text,text) OWNER TO storvex_web04_temporary_function_owner;
ALTER FUNCTION public."marketplaceBuyerDisputeProgressByTrackingToken"(text) OWNER TO storvex_web04_temporary_function_owner;
ALTER FUNCTION public."marketplaceDisputeAuditInsert"() OWNER TO storvex_web04_temporary_function_owner;
REVOKE ALL ON FUNCTION public."marketplaceBuyerOpenDispute"(text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public."marketplaceBuyerDisputeProgressByTrackingToken"(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public."marketplaceBuyerOpenDispute"(text,text,text) TO storvex_web03_app;
GRANT EXECUTE ON FUNCTION public."marketplaceBuyerDisputeProgressByTrackingToken"(text) TO storvex_web03_app;
DO $grants$
BEGIN
 IF has_table_privilege('storvex_web03_app','public."MarketplaceDisputeCase"','SELECT')
    OR has_table_privilege('storvex_web03_app','public."MarketplaceDisputeCase"','INSERT')
    OR has_table_privilege('storvex_web03_app','public."MarketplaceDisputeEvent"','SELECT')
    OR has_table_privilege('storvex_web03_app','public."MarketplaceDisputeCase"','UPDATE')
    OR has_table_privilege('storvex_web03_app','public."MarketplaceDisputeEvent"','DELETE')
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc p
      CROSS JOIN LATERAL pg_catalog.aclexplode(
        COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))
      ) acl
      WHERE p.oid = 'public."marketplaceBuyerOpenDispute"(text,text,text)'::pg_catalog.regprocedure
        AND acl.grantee = 0::oid
        AND acl.privilege_type = 'EXECUTE'
    ) THEN
   RAISE EXCEPTION 'STOP: Least privilege failed';
 END IF;
END;
$grants$;
-- None of these buyers/orders exist outside this rolled-back transaction.
INSERT INTO public."MarketplaceCustomer"(id,name,email,"countryCode","passwordHash") VALUES
 ('web04-integration-buyer-a','Buyer A','web04-buyer-a@example.invalid','RW','invalid-test-only'),
 ('web04-integration-buyer-b','Buyer B','web04-buyer-b@example.invalid','RW','invalid-test-only');
INSERT INTO public."MarketplaceRequest"(id,"tenantId","marketplaceCustomerId","requestNumber","trackingToken","clientRequestId","preferredContact","fulfilmentMethod","paymentMethod","customerName",currency,subtotal,"deliveryFee",total,"sellerNameSnapshot") VALUES
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','web03-tenant-a','web04-integration-buyer-a','WEB04-INTEG-A','web04_private_tracking_token_a123456789','web04-integ-client-a','WHATSAPP','PICKUP','PAY_ON_PICKUP','Buyer A','RWF',5000,0,5000,'WEB04 Seller A'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','web03-tenant-b','web04-integration-buyer-b','WEB04-INTEG-B','web04_private_tracking_token_b123456789','web04-integ-client-b','WHATSAPP','PICKUP','PAY_ON_PICKUP','Buyer B','RWF',5000,0,5000,'WEB04 Seller B');
-- Every real buyer API call uses this restricted role, not the superuser.
SET LOCAL ROLE storvex_web03_app;
DO $check$
DECLARE s text;
BEGIN
 s:=public."marketplaceBuyerOpenDispute"('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','web04-integration-buyer-a','ITEM_ISSUE');
 IF s <> 'OPEN' THEN RAISE EXCEPTION 'STOP: Buyer A case not recorded: %',s; END IF;
 s:=public."marketplaceBuyerOpenDispute"('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','web04-integration-buyer-a','OTHER');
 IF s <> 'OPEN' THEN RAISE EXCEPTION 'STOP: Duplicate attempt failed: %',s; END IF;
 s:=public."marketplaceBuyerOpenDispute"('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','web04-integration-buyer-b','OTHER');
 IF s <> 'UNAVAILABLE' THEN RAISE EXCEPTION 'STOP: Buyer impersonation succeeded'; END IF;
 s:=public."marketplaceBuyerOpenDispute"('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','web04-integration-buyer-b','DELIVERY_ISSUE');
 IF s <> 'OPEN' THEN RAISE EXCEPTION 'STOP: Buyer B case not recorded: %',s; END IF;
 s:=public."marketplaceBuyerDisputeProgressByTrackingToken"('web04_private_tracking_token_a123456789');
 IF s <> 'OPEN' THEN RAISE EXCEPTION 'STOP: Protected status reader mismatch: %',s; END IF;
 BEGIN
  PERFORM 1 FROM public."MarketplaceDisputeCase";
  RAISE EXCEPTION 'STOP: App role can directly SELECT private disputes';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END;
$check$;
RESET ROLE;
DO $audit$
BEGIN
 IF (SELECT count(*) FROM public."MarketplaceDisputeCase" WHERE "requestId" IN
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'))<>2 THEN
  RAISE EXCEPTION 'STOP: Duplicate or missing case record';
 END IF;
 IF (SELECT count(*) FROM public."MarketplaceDisputeEvent" WHERE "actorType"='BUYER')<>2 THEN
  RAISE EXCEPTION 'STOP: Immutable audit inserts missing or duplicated';
 END IF;
 BEGIN
  UPDATE public."MarketplaceDisputeCase" SET status='RESOLVED'
  WHERE "requestId"='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  RAISE EXCEPTION 'STOP: Unauthorized case transition was permitted';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM='STOP: Unauthorized case transition was permitted' THEN RAISE; END IF;
 END;
 BEGIN
  DELETE FROM public."MarketplaceDisputeEvent";
  RAISE EXCEPTION 'STOP: Audit history was deleted';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM='STOP: Audit history was deleted' THEN RAISE; END IF;
 END;
END;
$audit$;
ROLLBACK;
DO $done$
BEGIN
 IF to_regclass('public."MarketplaceDisputeEvent"') IS NOT NULL
   OR to_regclass('public."MarketplaceDisputeCase"') IS NOT NULL
   OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname='storvex_web04_temporary_function_owner') THEN
  RAISE EXCEPTION 'STOP: Transactional test changes persisted';
 END IF;
END;
$done$;
