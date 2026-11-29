-- STORVEX M3: pending-attempt queue admission and post-finalization ACK.
-- Isolated acceptance only. No live provider, payout or production activation.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='45s';

DO $pre$
BEGIN
  IF current_user<>'postgres' THEN
    RAISE EXCEPTION 'M3_FINANCIAL_RECOVERY_ADMIN_REQUIRED';
  END IF;
  IF current_database() !~ '^storvex_m3_accept_[0-9_]+$' THEN
    RAISE EXCEPTION 'M3_ISOLATED_ACCEPTANCE_DB_REQUIRED';
  END IF;
  IF to_regprocedure('public."marketplaceM3BindWebhookQueueCandidate"(text,bigint)') IS NULL OR
     to_regprocedure('public."marketplaceWeb05CompleteVerification"(text,text)') IS NULL OR
     to_regprocedure('public."marketplacePostVerifiedPaymentRealSchemaDraft"(text,text)') IS NULL OR
     to_regclass('public."MarketplaceWeb05VerificationTask"') IS NULL THEN
    RAISE EXCEPTION 'M3_FINANCIAL_RECOVERY_PREREQUISITES_MISSING';
  END IF;
  IF to_regprocedure('public."marketplaceM3EnqueueAttemptVerification"(text,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'M3_FINANCIAL_RECOVERY_ALREADY_INSTALLED';
  END IF;
END $pre$;

-- The original ledger DDL was installed by storvex_user, so PostgreSQL still
-- reports INSERT through implicit table ownership even though FORCE RLS and
-- the BE08 owner-only policies reject that role's rows. Complete the existing
-- protected-ownership contract before asserting the application ACL boundary.
-- Ownership changes metadata only; ledger rows and the BE08 poster are not
-- replaced or rewritten.
DO $ledger_ownership_preflight$
DECLARE object_name text; actual_owner text;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_roles
       WHERE rolname='storvex_marketplace_ledger_owner'
         AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls
         AND NOT rolcreatedb AND NOT rolcreaterole) THEN
    RAISE EXCEPTION 'M3_PROTECTED_LEDGER_OWNER_REQUIRED';
  END IF;
  IF EXISTS(SELECT 1 FROM pg_auth_members am
       JOIN pg_roles r ON r.oid=am.roleid
       WHERE r.rolname='storvex_marketplace_ledger_owner') THEN
    RAISE EXCEPTION 'M3_PROTECTED_LEDGER_OWNER_MEMBERSHIP_INVALID';
  END IF;
  FOREACH object_name IN ARRAY ARRAY['MarketplaceLedgerEvent','MarketplaceLedgerEntry'] LOOP
    SELECT pg_get_userbyid(c.relowner) INTO actual_owner
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname=object_name AND c.relkind='r'
        AND c.relrowsecurity AND c.relforcerowsecurity;
    IF actual_owner IS NULL OR actual_owner NOT IN
         ('storvex_user','storvex_marketplace_ledger_owner') THEN
      RAISE EXCEPTION 'M3_LEDGER_OWNERSHIP_PREREQUISITE_INVALID: % owner %',
        object_name,coalesce(actual_owner,'missing or RLS not forced');
    END IF;
  END LOOP;
  FOREACH object_name IN ARRAY ARRAY['marketplaceLedgerEventGuard','marketplaceLedgerEntryGuard'] LOOP
    SELECT pg_get_userbyid(p.proowner) INTO actual_owner
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname=object_name
        AND pg_get_function_identity_arguments(p.oid)='';
    IF actual_owner IS NULL OR actual_owner NOT IN
         ('storvex_user','storvex_marketplace_ledger_owner') THEN
      RAISE EXCEPTION 'M3_LEDGER_GUARD_OWNERSHIP_PREREQUISITE_INVALID: % owner %',
        object_name,coalesce(actual_owner,'missing');
    END IF;
  END LOOP;
END $ledger_ownership_preflight$;

ALTER TABLE public."MarketplaceLedgerEvent" OWNER TO storvex_marketplace_ledger_owner;
ALTER TABLE public."MarketplaceLedgerEntry" OWNER TO storvex_marketplace_ledger_owner;
ALTER FUNCTION public."marketplaceLedgerEventGuard"() OWNER TO storvex_marketplace_ledger_owner;
ALTER FUNCTION public."marketplaceLedgerEntryGuard"() OWNER TO storvex_marketplace_ledger_owner;
REVOKE ALL ON public."MarketplaceLedgerEvent",public."MarketplaceLedgerEntry"
  FROM storvex_user;
REVOKE ALL ON FUNCTION public."marketplaceLedgerEventGuard"(),
  public."marketplaceLedgerEntryGuard"() FROM PUBLIC,storvex_user;

-- The existing queue owner remains the only role able to write queue rows.
-- These reads are limited to proving the committed attempt and reservations;
-- neither the application role nor the HTTP login receives new privileges.
GRANT SELECT ON public."MarketplacePaymentAttempt",public."MarketplacePaymentIntent",
  public."MarketplaceRequest",public."MarketplaceRequestItem",
  public."MarketplaceRequestReservation",public."MarketplaceVerifiedTransaction",
  public."MarketplaceLedgerEvent"
TO storvex_web05_queue_owner;

DO $policies$
DECLARE rel text;
BEGIN
  FOREACH rel IN ARRAY ARRAY['MarketplacePaymentAttempt','MarketplacePaymentIntent',
    'MarketplaceRequest','MarketplaceRequestItem','MarketplaceRequestReservation',
    'MarketplaceVerifiedTransaction','MarketplaceLedgerEvent'] LOOP
    IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname=rel AND c.relrowsecurity) THEN
      EXECUTE format('CREATE POLICY m3_financial_queue_read ON public.%I FOR SELECT TO storvex_web05_queue_owner USING (true)',rel);
    END IF;
  END LOOP;
END $policies$;

CREATE FUNCTION public."marketplaceM3EnqueueAttemptVerification"(
  p_tenant text,p_attempt text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog
AS $body$
DECLARE v record; task record;
BEGIN
  IF p_tenant IS NULL OR p_tenant !~ '^[A-Za-z0-9_-]{1,100}$' OR
     p_attempt IS NULL OR p_attempt !~ '^[A-Za-z0-9_-]{1,100}$' THEN
    RAISE EXCEPTION 'M3_QUEUE_INVALID_ATTEMPT' USING ERRCODE='22023';
  END IF;
  SELECT a.id,a."tenantId",a."intentId",a."providerTransactionId",i."requestId"
  INTO v
  FROM public."MarketplacePaymentAttempt" a
  JOIN public."MarketplacePaymentIntent" i
    ON i.id=a."intentId" AND i."tenantId"=a."tenantId"
  JOIN public."MarketplaceRequest" o
    ON o.id=i."requestId" AND o."tenantId"=i."tenantId"
  WHERE a.id=p_attempt AND a."tenantId"=p_tenant
    AND a.provider='FLUTTERWAVE' AND a.currency='RWF' AND a.status='PENDING'
    AND a."providerTransactionId" ~ '^[1-9][0-9]{0,18}$'
    AND i.status='PROCESSING' AND i.currency='RWF' AND i."countryCode"='RW'
    AND i."commissionRateBps"=300 AND i."commissionBaseKind"='ITEM_SUBTOTAL'
    AND i."commissionApprovedAt" IS NOT NULL AND o.status='CONFIRMED'
  FOR SHARE OF a,i,o;
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public."MarketplaceRequestItem" item
       WHERE item."requestId"=v."requestId") OR EXISTS(
       SELECT 1 FROM public."MarketplaceRequestItem" item
       WHERE item."requestId"=v."requestId" AND NOT EXISTS(
         SELECT 1 FROM public."MarketplaceRequestReservation" res
         WHERE res."requestId"=item."requestId" AND res."requestItemId"=item.id
           AND res."tenantId"=p_tenant AND res."productId"=item."productId"
           AND res."releasedAt" IS NULL AND res."completedAt" IS NULL
         GROUP BY res."requestItemId" HAVING sum(res.quantity)=item.quantity)) THEN
    RAISE EXCEPTION 'M3_QUEUE_ATTEMPT_NOT_ELIGIBLE' USING ERRCODE='42501';
  END IF;
  INSERT INTO public."MarketplaceWeb05VerificationTask"("tenantId",kind,"recordId")
  VALUES(p_tenant,'PAYMENT',p_attempt)
  ON CONFLICT ("tenantId",kind,"recordId") DO NOTHING;
  SELECT id,state INTO task FROM public."MarketplaceWeb05VerificationTask"
  WHERE "tenantId"=p_tenant AND kind='PAYMENT' AND "recordId"=p_attempt;
  RETURN jsonb_build_object('jobId',task.id::text,'state',task.state,
    'financialReleaseAuthorized',false);
END $body$;
ALTER FUNCTION public."marketplaceM3EnqueueAttemptVerification"(text,text)
  OWNER TO storvex_web05_queue_owner;
REVOKE ALL ON FUNCTION public."marketplaceM3EnqueueAttemptVerification"(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public."marketplaceM3EnqueueAttemptVerification"(text,text)
  TO storvex_web05_queue_producer;

-- Do not replace marketplaceWeb05CompleteVerification here. It is shared
-- WEB-05 infrastructure whose PAYMENT identity is a verified transaction and
-- whose TRANSFER identity is a settlement. Pending-attempt completion uses the
-- additive marketplaceM3CompleteAttemptVerification installed by the
-- corrective finalization migration.

DO $accept$
BEGIN
  IF (SELECT pg_get_userbyid(relowner)<>'storvex_marketplace_ledger_owner'
        OR NOT relrowsecurity OR NOT relforcerowsecurity
      FROM pg_class WHERE oid='public."MarketplaceLedgerEvent"'::regclass) OR
     (SELECT pg_get_userbyid(relowner)<>'storvex_marketplace_ledger_owner'
        OR NOT relrowsecurity OR NOT relforcerowsecurity
      FROM pg_class WHERE oid='public."MarketplaceLedgerEntry"'::regclass) OR
     has_function_privilege('storvex_user',
       'public."marketplaceM3EnqueueAttemptVerification"(text,text)','EXECUTE') OR
     has_table_privilege('storvex_user','public."MarketplaceLedgerEvent"','INSERT') OR
     has_table_privilege('storvex_user','public."MarketplaceLedgerEntry"','INSERT') OR
     NOT has_function_privilege('storvex_web05_queue_producer',
       'public."marketplaceM3EnqueueAttemptVerification"(text,text)','EXECUTE') THEN
    RAISE EXCEPTION 'M3_FINANCIAL_RECOVERY_PRIVILEGE_INVALID';
  END IF;
END $accept$;
COMMIT;
