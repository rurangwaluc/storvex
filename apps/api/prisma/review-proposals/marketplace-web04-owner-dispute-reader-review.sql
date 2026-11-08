-- WEB-04 REVIEW ONLY. DO NOT RUN AGAINST SHARED, PRODUCTION OR LIVE FINANCE DATABASES.
-- Requires installed/verified WEB-04 case + event tables, protected owner locks,
-- dedicated NOLOGIN function owner and independently reviewed EXECUTE-only grants.
-- Runtime role MUST NOT have direct access to protected auth/case/event tables.
CREATE FUNCTION public."marketplaceOwnerDisputeByOrder"(
 p_tenant text,p_order text,p_account text,p_membership text,p_raw_session text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $web04_owner_read$
DECLARE v_account record;v_session record;v_member record;v_tenant record;v_case record;v_order record;v_history jsonb;
BEGIN
 IF p_tenant IS NULL OR p_tenant !~ '^[A-Za-z0-9_-]{1,128}$'
  OR p_order IS NULL OR p_order !~* '^[0-9a-f]{8}-[0-9a-f-]{27}$'
  OR p_account IS NULL OR p_account !~ '^[A-Za-z0-9_-]{1,128}$'
  OR p_membership IS NULL OR p_membership !~ '^[A-Za-z0-9_-]{1,128}$'
  OR p_raw_session IS NULL OR p_raw_session !~ '^[a-f0-9]{64}$' THEN RETURN NULL;END IF;
 -- Mirror transition's transaction-scoped lock order to prevent revocation races.
 SELECT a.id,a.status,a."emailVerifiedAt" INTO v_account FROM public."StorvexAccount" a WHERE a.id=p_account FOR UPDATE;
 SELECT s.id,s."isRevoked",s."expiresAt" INTO v_session FROM public."StorvexAccountSession" s
  WHERE s."accountId"=p_account AND s."tokenId"=encode(sha256(convert_to(p_raw_session,'UTF8')),'hex') FOR UPDATE;
 SELECT m.id,m.role::text AS role,m.status::text AS status INTO v_member FROM public."StorvexBusinessMembership" m
  WHERE m.id=p_membership AND m."tenantId"=p_tenant AND m."accountId"=p_account FOR UPDATE;
 SELECT t.id,t.status::text AS status INTO v_tenant FROM public."Tenant" t WHERE t.id=p_tenant FOR UPDATE;
 IF v_account.id IS NULL OR v_account.status<>'ACTIVE' OR v_account."emailVerifiedAt" IS NULL
  OR v_session.id IS NULL OR v_session."isRevoked" IS DISTINCT FROM false OR v_session."expiresAt"<=transaction_timestamp()
  OR v_member.id IS NULL OR v_member.role<>'OWNER' OR v_member.status<>'ACTIVE'
  OR v_tenant.id IS NULL OR v_tenant.status<>'ACTIVE' THEN RETURN NULL; END IF;
 SELECT r.id INTO v_order FROM public."MarketplaceRequest" r WHERE r.id=p_order AND r."tenantId"=p_tenant;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT d.id,d.status INTO v_case FROM public."MarketplaceDisputeCase" d
 WHERE d."requestId"=p_order AND d."tenantId"=p_tenant;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','NONE_RECORDED','caseId',NULL,'history','[]'::jsonb); END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('status',e."toStatus",'actor',e."actorType",'at',e."occurredAt") ORDER BY e."occurredAt",e.id),'[]'::jsonb)
 INTO v_history FROM (SELECT * FROM public."MarketplaceDisputeEvent" WHERE "caseId"=v_case.id AND "tenantId"=p_tenant ORDER BY "occurredAt" DESC,id DESC LIMIT 50) e;
 RETURN jsonb_build_object('status',v_case.status,'caseId',v_case.id,'history',v_history);
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END;
$web04_owner_read$;
REVOKE ALL ON FUNCTION public."marketplaceOwnerDisputeByOrder"(text,text,text,text,text) FROM PUBLIC;
-- Never GRANT to PUBLIC. App role receives EXECUTE ONLY after isolated acceptance.
