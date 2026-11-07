-- STORVEX WEB-04 OPERATOR / ISOLATED PRIVATE CLUSTER TEST ONLY
-- All changes (roles, fixtures, grants, functions and dispute tables) ROLLBACK.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '5s';
DO $safe$
BEGIN
 IF current_database() <> 'storvex_web03_integration' THEN
  RAISE EXCEPTION 'STOP: Only dedicated isolated integration DB permitted';
 END IF;
 IF to_regclass('public."MarketplaceDisputeCase"') IS NOT NULL
 OR to_regclass('public."MarketplaceDisputeEvent"') IS NOT NULL
 OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname = 'storvex_web04_operator_function_owner') THEN
  RAISE EXCEPTION 'STOP: Existing dispute objects/role; do not overwrite';
 END IF;
END $safe$;
CREATE ROLE storvex_web04_temporary_function_owner NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS;
CREATE ROLE storvex_web04_operator_function_owner NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS;
\i apps/api/prisma/review-proposals/marketplace-web04-dispute-progress-review.sql
\i apps/api/prisma/review-proposals/marketplace-web04-dispute-lifecycle-review.sql
GRANT USAGE ON SCHEMA public TO storvex_web04_temporary_function_owner, storvex_web04_operator_function_owner;
GRANT SELECT ON public."MarketplaceRequest", public."MarketplaceDisputeCase" TO storvex_web04_temporary_function_owner;
GRANT INSERT ON public."MarketplaceDisputeCase", public."MarketplaceDisputeEvent" TO storvex_web04_temporary_function_owner;
ALTER FUNCTION public."marketplaceBuyerOpenDispute"(text,text,text) OWNER TO storvex_web04_temporary_function_owner;
ALTER FUNCTION public."marketplaceBuyerDisputeProgressByTrackingToken"(text) OWNER TO storvex_web04_temporary_function_owner;
ALTER FUNCTION public."marketplaceDisputeAuditInsert"() OWNER TO storvex_web04_temporary_function_owner;
GRANT EXECUTE ON FUNCTION public."marketplaceBuyerOpenDispute"(text,text,text) TO storvex_web03_app;
GRANT EXECUTE ON FUNCTION public."marketplaceBuyerDisputeProgressByTrackingToken"(text) TO storvex_web03_app;
-- Operator proposal replaces the default denying audit trigger function.
\i apps/api/prisma/review-proposals/marketplace-web04-operator-transitions-review.sql
ALTER FUNCTION public."marketplaceDisputeAuditInsert"() OWNER TO storvex_web04_operator_function_owner;
ALTER FUNCTION public."marketplaceOperatorAdvanceDispute"(text,text,text,text,text,text) OWNER TO storvex_web04_operator_function_owner;
GRANT SELECT ON public."StorvexAccount",public."StorvexAccountSession",public."StorvexBusinessMembership",public."Tenant",public."MarketplaceDisputeCase" TO storvex_web04_operator_function_owner;
GRANT UPDATE (status,"updatedAt") ON public."MarketplaceDisputeCase" TO storvex_web04_operator_function_owner;
GRANT INSERT ON public."MarketplaceDisputeEvent" TO storvex_web04_operator_function_owner;
-- The sealed NOLOGIN function owner, NEVER the runtime app role, can acquire
-- auth-row FOR UPDATE locks. UPDATE(id) is the narrow privilege required.
GRANT UPDATE (id) ON public."StorvexAccount", public."StorvexAccountSession",
 public."StorvexBusinessMembership", public."Tenant" TO storvex_web04_operator_function_owner;

REVOKE ALL ON FUNCTION public."marketplaceOperatorAdvanceDispute"(text,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public."marketplaceOperatorAdvanceDispute"(text,text,text,text,text,text) TO storvex_web03_app;
DO $privileges$
DECLARE f oid;
BEGIN
 f := 'public."marketplaceOperatorAdvanceDispute"(text,text,text,text,text,text)'::regprocedure;
 IF has_table_privilege('storvex_web03_app','public."StorvexAccountSession"','SELECT')
 OR has_table_privilege('storvex_web03_app','public."StorvexAccountSession"','UPDATE')
 OR has_table_privilege('storvex_web03_app','public."StorvexBusinessMembership"','UPDATE')
 OR (SELECT p.prosecdef FROM pg_proc p WHERE p.oid=f) IS DISTINCT FROM true
 OR (SELECT p.proowner FROM pg_proc p WHERE p.oid=f) <> 'storvex_web04_operator_function_owner'::regrole
 OR (SELECT rolbypassrls FROM pg_roles WHERE rolname='storvex_web04_operator_function_owner') IS DISTINCT FROM true
 OR has_table_privilege('storvex_web03_app','public."MarketplaceDisputeCase"','SELECT,UPDATE')
 OR has_table_privilege('storvex_web03_app','public."MarketplaceDisputeEvent"','SELECT,INSERT,UPDATE,DELETE')
 OR EXISTS (SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) a
    WHERE p.oid=f AND a.grantee=0 AND a.privilege_type='EXECUTE')
 OR EXISTS (SELECT 1 FROM pg_auth_members WHERE roleid='storvex_web04_operator_function_owner'::regrole)
 THEN RAISE EXCEPTION 'STOP: Operator privilege isolation failed'; END IF;
END $privileges$;
-- Fake customers/orders only; rollback leaves no records.
INSERT INTO public."MarketplaceCustomer"(id,name,email,"countryCode","passwordHash") VALUES
 ('web04-op-buyer-a','Buyer A','web04-operator-a@example.invalid','RW','test-only'),
 ('web04-op-buyer-b','Buyer B','web04-operator-b@example.invalid','RW','test-only');
INSERT INTO public."MarketplaceRequest"(id,"tenantId","marketplaceCustomerId","requestNumber","trackingToken","clientRequestId","preferredContact","fulfilmentMethod","paymentMethod","customerName",currency,subtotal,"deliveryFee",total,"sellerNameSnapshot") VALUES
 ('aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaaa','web03-tenant-a','web04-op-buyer-a','WEB04-OP-A','web04_operator_tracking_a123456789','web04-operator-client-a','WHATSAPP','PICKUP','PAY_ON_PICKUP','Buyer A','RWF',5000,0,5000,'Seller A'),
 ('bbbb1111-bbbb-4bbb-8bbb-bbbbbbbbbbbb','web03-tenant-b','web04-op-buyer-b','WEB04-OP-B','web04_operator_tracking_b123456789','web04-operator-client-b','WHATSAPP','PICKUP','PAY_ON_PICKUP','Buyer B','RWF',5000,0,5000,'Seller B');
-- Buyer function operates as definer, not as a direct table grantee.
SET LOCAL ROLE storvex_web03_app;
DO $open$
BEGIN
 IF public."marketplaceBuyerOpenDispute"('aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaaa','web04-op-buyer-a','OTHER') <> 'OPEN'
 OR public."marketplaceBuyerOpenDispute"('bbbb1111-bbbb-4bbb-8bbb-bbbbbbbbbbbb','web04-op-buyer-b','OTHER') <> 'OPEN' THEN
 RAISE EXCEPTION 'STOP: Buyer-owned cases could not open'; END IF;
END $open$;
RESET ROLE;
-- Actual active OWNER account, verified session, and membership.
INSERT INTO public."StorvexAccount"(id,"fullName",email,"emailVerifiedAt",status,"updatedAt")
VALUES ('web04-operator-account','Authorized Test Owner','web04-owner@example.invalid',transaction_timestamp(),'ACTIVE',transaction_timestamp());
INSERT INTO public."StorvexBusinessMembership"(id,"accountId","tenantId",role,status,"updatedAt")
VALUES ('web04-operator-membership','web04-operator-account','web03-tenant-a','OWNER','ACTIVE',transaction_timestamp());
INSERT INTO public."StorvexAccountSession"(id,"accountId","tokenId","expiresAt","isRevoked")
VALUES ('web04-operator-session','web04-operator-account',encode(sha256(convert_to(repeat('a',64),'UTF8')),'hex'),transaction_timestamp()+interval '1 day',false);
UPDATE public."Tenant" SET status='ACTIVE' WHERE id='web03-tenant-a';
SELECT set_config('web04.case_a',(SELECT id::text FROM public."MarketplaceDisputeCase" WHERE "requestId"='aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), true);
SELECT set_config('web04.case_b',(SELECT id::text FROM public."MarketplaceDisputeCase" WHERE "requestId"='bbbb1111-bbbb-4bbb-8bbb-bbbbbbbbbbbb'), true);
SET LOCAL ROLE storvex_web03_app;
DO $success$
DECLARE r text;
BEGIN
 r:=public."marketplaceOperatorAdvanceDispute"('web03-tenant-a', current_setting('web04.case_a'), 'UNDER_REVIEW','web04-operator-account','web04-operator-membership', repeat('a',64));
 IF r <> 'UNDER_REVIEW' THEN RAISE EXCEPTION 'STOP: Authorized owner transition failed: %',r; END IF;
END $success$;
DO $check$
DECLARE r text;
BEGIN
 r:=public."marketplaceOperatorAdvanceDispute"('web03-tenant-a', current_setting('web04.case_b'),'RESOLVED','web04-operator-account','web04-operator-membership',repeat('a',64));
 IF r <> 'UNAVAILABLE' THEN RAISE EXCEPTION 'STOP: Cross-tenant update permitted'; END IF;
END $check$;
RESET ROLE;
DO $audit$
BEGIN
 IF (SELECT status FROM public."MarketplaceDisputeCase" WHERE id=current_setting('web04.case_a')::uuid) <> 'UNDER_REVIEW' THEN
 RAISE EXCEPTION 'STOP: Authorized transition not persisted in transaction'; END IF;
 IF (SELECT count(*) FROM public."MarketplaceDisputeEvent" WHERE "caseId"=current_setting('web04.case_a')::uuid AND "actorType"='AUTHORIZED_OPERATOR') <> 1 THEN
 RAISE EXCEPTION 'STOP: Operator event missing or duplicated'; END IF;
 BEGIN
 DELETE FROM public."MarketplaceDisputeEvent" WHERE "caseId"=current_setting('web04.case_a')::uuid;
 RAISE EXCEPTION 'STOP: Audit delete allowed';
 EXCEPTION WHEN raise_exception THEN
 IF SQLERRM='STOP: Audit delete allowed' THEN RAISE; END IF;
 END;
END $audit$;
UPDATE public."StorvexAccountSession" SET "isRevoked"=true,"revokedAt"=transaction_timestamp() WHERE id='web04-operator-session';
SET LOCAL ROLE storvex_web03_app;
DO $revoked$
DECLARE r text;
BEGIN
 r:=public."marketplaceOperatorAdvanceDispute"('web03-tenant-a', current_setting('web04.case_a'),'RESOLVED','web04-operator-account','web04-operator-membership',repeat('a',64));
 IF r <> 'UNAVAILABLE' THEN RAISE EXCEPTION 'STOP: Revoked session permitted transition'; END IF;
END $revoked$;
RESET ROLE;
DO $remaining$
BEGIN
 IF (SELECT count(*) FROM public."MarketplaceDisputeEvent" WHERE "actorType"='AUTHORIZED_OPERATOR')<>1 THEN
 RAISE EXCEPTION 'STOP: Revocation altered audit history'; END IF;
END $remaining$;
ROLLBACK;
DO $clean$
BEGIN
 IF to_regclass('public."MarketplaceDisputeCase"') IS NOT NULL
 OR to_regclass('public."MarketplaceDisputeEvent"') IS NOT NULL
 OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN ('storvex_web04_temporary_function_owner','storvex_web04_operator_function_owner')) THEN
 RAISE EXCEPTION 'STOP: WEB-04 transaction did not roll back'; END IF;
END $clean$;
\echo 'PASS: Operator permissions, cases, cross-tenant denial, owner revocation, audit and rollback.'
