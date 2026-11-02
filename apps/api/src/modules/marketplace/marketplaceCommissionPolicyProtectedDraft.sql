-- BE-04 protected draft operation / REVIEW ONLY: do not apply to production.
-- Install only in an isolated test database, with protected owner preprovisioned.
-- No EXECUTE grant and no financial activation.
CREATE FUNCTION public."marketplaceCreateCommissionPolicyDraft"(
  p_actor_id text, p_tenant_id text, p_rate_bps integer, p_policy_id text
) RETURNS TABLE("id" text,"tenantId" text,"version" integer,"status" text,
                "countryCode" text,"currency" text,"commissionBase" text,"rateBps" integer)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $be04$
DECLARE v_version integer;
BEGIN
  IF p_actor_id IS NULL OR p_actor_id !~ '^[A-Za-z0-9_-]{1,128}$'
     OR p_tenant_id IS NULL OR p_tenant_id !~ '^[A-Za-z0-9_-]{1,128}$'
     OR p_policy_id IS NULL OR p_policy_id !~ '^[A-Za-z0-9_-]{1,128}$'
     OR p_rate_bps IS NULL OR p_rate_bps NOT BETWEEN 0 AND 10000 THEN
    RAISE EXCEPTION 'Invalid draft request' USING ERRCODE='22023';
  END IF;
  -- Protected function acts on the CURRENT committed platform staff row.
  PERFORM 1 FROM public."platform_users" p
   WHERE p.id=p_actor_id AND p.role::text='PLATFORM_OWNER' AND p."isActive"=true
   FOR UPDATE OF p;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Platform Owner required' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public."Tenant" t WHERE t.id=p_tenant_id FOR UPDATE OF t;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tenant unavailable' USING ERRCODE='42501';
  END IF;
  SELECT COALESCE(MAX(cp."version"),0)+1 INTO v_version
    FROM public."MarketplaceCommissionPolicy" cp WHERE cp."tenantId"=p_tenant_id;
  IF v_version IS NULL OR v_version < 1 THEN
    RAISE EXCEPTION 'Policy version invalid' USING ERRCODE='22003';
  END IF;
  INSERT INTO public."MarketplaceCommissionPolicy"("id","tenantId","version",
    "countryCode","currency","commissionBase","rateBps","status")
  VALUES(p_policy_id,p_tenant_id,v_version,'RW','RWF','ITEM_SUBTOTAL',p_rate_bps,'DRAFT');
  RETURN QUERY SELECT cp."id",cp."tenantId",cp."version",cp."status",
   cp."countryCode",cp."currency",cp."commissionBase",cp."rateBps"
   FROM public."MarketplaceCommissionPolicy" cp WHERE cp."id"=p_policy_id
     AND cp."tenantId"=p_tenant_id AND cp."status"='DRAFT';
END;
$be04$;
ALTER FUNCTION public."marketplaceCreateCommissionPolicyDraft"(text,text,integer,text)
OWNER TO storvex_marketplace_policy_owner;
REVOKE ALL ON FUNCTION public."marketplaceCreateCommissionPolicyDraft"(text,text,integer,text) FROM PUBLIC;
-- Deliberately NO EXECUTE grant: a dedicated isolated provider/role must be
-- reviewed, provisioned, and integration-tested before enabling draft writes.
