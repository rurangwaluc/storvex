BEGIN;

SET LOCAL statement_timeout='30s';
SET LOCAL lock_timeout='3s';

DO $guard$
BEGIN
  IF current_database()<>'storvex_local' THEN
    RAISE EXCEPTION 'WRONG_DATABASE';
  END IF;

  IF to_regprocedure(
    'public."marketplaceSellerRegisterDraft"(text,text,text)'
  ) IS NOT NULL
  OR to_regclass(
    'public."MarketplaceSellerSubaccountDraftAudit"'
  ) IS NOT NULL
  OR EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname='storvex_marketplace_seller_draft_owner'
  ) THEN
    RAISE EXCEPTION 'REGISTRATION_FOUNDATION_ALREADY_EXISTS';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_class
    WHERE oid='public."MarketplaceSellerSubaccount"'::regclass
      AND relrowsecurity AND relforcerowsecurity
  ) THEN
    RAISE EXCEPTION 'SELLER_SUBACCOUNT_RLS_REQUIRED';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public."MarketplaceSellerSubaccount"
    WHERE status IN (
      'DRAFT','PENDING_VERIFICATION',
      'VERIFIED','SUSPENDED'
    )
    GROUP BY "tenantId"
    HAVING count(*)>1
  ) THEN
    RAISE EXCEPTION 'EXISTING_DUPLICATE_ACTIVE_SELLERS';
  END IF;
END
$guard$;

CREATE ROLE storvex_marketplace_seller_draft_owner
  NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
  NOREPLICATION NOBYPASSRLS NOINHERIT;

CREATE UNIQUE INDEX "MPSellerSubaccount_one_active_per_tenant"
ON public."MarketplaceSellerSubaccount" ("tenantId")
WHERE status IN (
  'DRAFT','PENDING_VERIFICATION',
  'VERIFIED','SUSPENDED'
);

CREATE TABLE public."MarketplaceSellerSubaccountDraftAudit" (
  "id" text PRIMARY KEY,
  "subaccountId" text NOT NULL,
  "tenantId" text NOT NULL,
  "actorAccountId" text NOT NULL,
  "actorMembershipId" text NOT NULL,
  "eventType" text NOT NULL
    CHECK ("eventType"='DRAFT_CREATED'),
  "createdAt" timestamp(3) NOT NULL
    DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MPSellerDraftAudit_subaccount_fk"
    FOREIGN KEY ("subaccountId","tenantId")
    REFERENCES public."MarketplaceSellerSubaccount"
      ("id","tenantId")
    ON DELETE RESTRICT
);

CREATE UNIQUE INDEX "MPSellerDraftAudit_unique_creation"
ON public."MarketplaceSellerSubaccountDraftAudit"
  ("subaccountId","eventType");

ALTER TABLE public."MarketplaceSellerSubaccountDraftAudit"
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."MarketplaceSellerSubaccountDraftAudit"
  FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public."MarketplaceSellerSubaccountDraftAudit"
FROM PUBLIC;

GRANT USAGE ON SCHEMA public
TO storvex_marketplace_seller_draft_owner;

GRANT SELECT ON
  public."StorvexAccount",
  public."StorvexAccountSession",
  public."StorvexBusinessMembership",
  public."Tenant",
  public."MarketplaceSellerSubaccount"
TO storvex_marketplace_seller_draft_owner;

-- Minimum column UPDATE privilege needed for
-- PostgreSQL SELECT ... FOR SHARE row locking.
GRANT UPDATE ("id") ON
  public."StorvexAccount",
  public."StorvexAccountSession",
  public."StorvexBusinessMembership",
  public."Tenant"
TO storvex_marketplace_seller_draft_owner;

GRANT INSERT ON
  public."MarketplaceSellerSubaccount",
  public."MarketplaceSellerSubaccountDraftAudit"
TO storvex_marketplace_seller_draft_owner;

CREATE POLICY marketplace_seller_draft_read_v1
ON public."MarketplaceSellerSubaccount"
FOR SELECT
TO storvex_marketplace_seller_draft_owner
USING (true);

CREATE POLICY marketplace_seller_draft_insert_v1
ON public."MarketplaceSellerSubaccount"
FOR INSERT
TO storvex_marketplace_seller_draft_owner
WITH CHECK (
  "status"='DRAFT'
  AND "provider"='FLUTTERWAVE'
  AND "countryCode"='RW'
  AND "currency"='RWF'
  AND "providerSubaccountId" IS NULL
  AND "settlementFingerprint" IS NULL
  AND "verificationEvidenceId" IS NULL
  AND "verifiedAt" IS NULL
  AND NOT "splitCheckoutEnabled"
  AND NOT "payoutEnabled"
  AND NOT "financialOperationsEnabled"
);

CREATE POLICY marketplace_seller_draft_audit_insert_v1
ON public."MarketplaceSellerSubaccountDraftAudit"
FOR INSERT
TO storvex_marketplace_seller_draft_owner
WITH CHECK ("eventType"='DRAFT_CREATED');

CREATE FUNCTION public."marketplaceSellerRegisterDraft"(
  p_account_id text,
  p_membership_id text,
  p_tenant_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog
AS $function$
DECLARE
  v_existing record;
  v_id text;
BEGIN
  IF p_account_id IS NULL
     OR p_membership_id IS NULL
     OR p_tenant_id IS NULL
     OR p_account_id !~ '^[A-Za-z0-9_-]{1,128}$'
     OR p_membership_id !~ '^[A-Za-z0-9_-]{1,128}$'
     OR p_tenant_id !~ '^[A-Za-z0-9_-]{1,128}$'
  THEN
    RAISE EXCEPTION 'SELLER_DRAFT_INVALID_INPUT'
      USING ERRCODE='42501';
  END IF;

  -- Serialize concurrent registration for one tenant.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_tenant_id,730051)
  );

  -- Revalidate active, verified account and membership.
  -- The eventual API must supply identity only from its
  -- authenticated server-side session and OWNER guard.
  PERFORM 1
  FROM public."StorvexAccount" a
  JOIN public."StorvexBusinessMembership" m
    ON m."accountId"=a."id"
  JOIN public."Tenant" t
    ON t."id"=m."tenantId"
  WHERE a."id"=p_account_id
    AND a."status"='ACTIVE'
    AND a."emailVerifiedAt" IS NOT NULL
    AND m."id"=p_membership_id
    AND m."tenantId"=p_tenant_id
    AND m."role"::text='OWNER'
    AND m."status"::text='ACTIVE'
    AND t."status"::text='ACTIVE'
    AND t."countryCode"='RW'
    AND t."currencyCode"='RWF'
    AND EXISTS (
      SELECT 1
      FROM public."StorvexAccountSession" s
      WHERE s."accountId"=a."id"
        AND NOT s."isRevoked"
        AND s."expiresAt">transaction_timestamp()
    )
  FOR SHARE OF a,m,t;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SELLER_DRAFT_OWNER_DENIED'
      USING ERRCODE='42501';
  END IF;

  SELECT "id","status" INTO v_existing
  FROM public."MarketplaceSellerSubaccount"
  WHERE "tenantId"=p_tenant_id
    AND "status" IN (
      'DRAFT','PENDING_VERIFICATION',
      'VERIFIED','SUSPENDED'
    )
  LIMIT 1;

  IF FOUND THEN
    IF v_existing."status"<>'DRAFT' THEN
      RAISE EXCEPTION 'SELLER_SUBACCOUNT_ALREADY_REGISTERED'
        USING ERRCODE='23505';
    END IF;

    RETURN pg_catalog.jsonb_build_object(
      'id',v_existing."id",
      'tenantId',p_tenant_id,
      'status','DRAFT',
      'created',false,
      'reviewOnly',true,
      'financialOperationsEnabled',false
    );
  END IF;

  v_id:='svx_seller_draft_' ||
    replace(pg_catalog.gen_random_uuid()::text,'-','');

  INSERT INTO public."MarketplaceSellerSubaccount"(
    "id","tenantId","provider",
    "countryCode","currency","status",
    "splitCheckoutEnabled","payoutEnabled",
    "financialOperationsEnabled"
  ) VALUES (
    v_id,p_tenant_id,'FLUTTERWAVE',
    'RW','RWF','DRAFT',
    false,false,false
  );

  INSERT INTO public."MarketplaceSellerSubaccountDraftAudit"(
    "id","subaccountId","tenantId",
    "actorAccountId","actorMembershipId","eventType"
  ) VALUES (
    pg_catalog.gen_random_uuid()::text,
    v_id,p_tenant_id,p_account_id,
    p_membership_id,'DRAFT_CREATED'
  );

  RETURN pg_catalog.jsonb_build_object(
    'id',v_id,
    'tenantId',p_tenant_id,
    'status','DRAFT',
    'created',true,
    'reviewOnly',true,
    'financialOperationsEnabled',false
  );
END
$function$;

ALTER FUNCTION public."marketplaceSellerRegisterDraft"(
  text,text,text
)
OWNER TO storvex_marketplace_seller_draft_owner;

REVOKE ALL ON FUNCTION
  public."marketplaceSellerRegisterDraft"(text,text,text)
FROM PUBLIC;

-- No application role receives EXECUTE yet.
-- This remains private until HTTP authorization,
-- session binding and concurrency acceptance pass.

DO $verify$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname='storvex_marketplace_seller_draft_owner'
      AND (rolcanlogin OR rolsuper OR rolbypassrls)
  ) THEN
    RAISE EXCEPTION 'UNSAFE_REGISTRATION_OWNER';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc p
    WHERE p.oid =
      'public."marketplaceSellerRegisterDraft"(text,text,text)'::regprocedure
      AND EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(
          COALESCE(p.proacl, pg_catalog.acldefault('f',p.proowner))
        ) acl
        WHERE acl.grantee=0
          AND acl.privilege_type='EXECUTE'
      )
  ) THEN
    RAISE EXCEPTION 'PUBLIC_EXECUTION_NOT_REVOKED';
  END IF;

  RAISE NOTICE 'PASS: Restricted registration role';
  RAISE NOTICE 'PASS: Protected DRAFT insert policy';
  RAISE NOTICE 'PASS: One active application per tenant';
  RAISE NOTICE 'PASS: Durable audit foundation';
  RAISE NOTICE 'PASS: No public execution permission';
END
$verify$;

COMMIT;
