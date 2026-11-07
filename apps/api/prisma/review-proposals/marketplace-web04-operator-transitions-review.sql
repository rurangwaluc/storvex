-- STORVEX WEB-04 REVIEW ONLY — NOT A MIGRATION OR APPROVED DEPLOYMENT.
-- Requires prior buyer dispute progress + lifecycle proposals, a separate
-- NOLOGIN NOINHERIT operator function owner, and transaction-scoped auth review.
-- DO NOT INSTALL IN SHARED DATABASES. NO FINANCIAL OPERATIONS.
-- This design replaces the original status-blocking trigger ONLY after
-- independent DBA review of role ownership, grants, default ACLs and tests.
-- The SECURITY DEFINER function itself acquires all four authorization locks.
-- The runtime app role must NOT receive direct auth-table UPDATE/SELECT grants.

CREATE OR REPLACE FUNCTION public."marketplaceDisputeAuditInsert"()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp AS $web04_audit_v2$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public."MarketplaceDisputeEvent"("caseId","tenantId","toStatus","actorType","reasonCode")
    VALUES (NEW.id, NEW."tenantId", NEW.status, 'BUYER', NEW."reasonCode");
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.id IS DISTINCT FROM NEW.id OR OLD."tenantId" IS DISTINCT FROM NEW."tenantId"
      OR OLD."requestId" IS DISTINCT FROM NEW."requestId"
      OR OLD."reasonCode" IS DISTINCT FROM NEW."reasonCode" THEN
      RAISE EXCEPTION 'DISPUTE_IMMUTABLE_IDENTITY';
    END IF;
    IF OLD.status IS DISTINCT FROM NEW.status THEN
      IF current_user <> 'storvex_web04_operator_function_owner' THEN
        RAISE EXCEPTION 'DISPUTE_OPERATOR_TRANSITION_NOT_AUTHORIZED';
      END IF;
      IF NOT (
        (OLD.status='OPEN' AND NEW.status IN ('UNDER_REVIEW','WAITING_FOR_BUYER')) OR
        (OLD.status='UNDER_REVIEW' AND NEW.status IN ('WAITING_FOR_BUYER','RESOLVED','CLOSED')) OR
        (OLD.status='WAITING_FOR_BUYER' AND NEW.status IN ('UNDER_REVIEW','RESOLVED','CLOSED')) OR
        (OLD.status='RESOLVED' AND NEW.status='CLOSED')
      ) THEN RAISE EXCEPTION 'DISPUTE_INVALID_TRANSITION'; END IF;
      INSERT INTO public."MarketplaceDisputeEvent"("caseId","tenantId","fromStatus","toStatus","actorType")
      VALUES (NEW.id,NEW."tenantId",OLD.status,NEW.status,'AUTHORIZED_OPERATOR');
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'DISPUTE_OPERATION_NOT_ALLOWED';
END;
$web04_audit_v2$;
REVOKE ALL ON FUNCTION public."marketplaceDisputeAuditInsert"() FROM PUBLIC;

CREATE FUNCTION public."marketplaceOperatorAdvanceDispute"(
  p_tenant text, p_case text, p_next text,
  p_account text, p_membership text, p_raw_session text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $web04_operator$
DECLARE v_case record; v_member record; v_account record; v_session record; v_tenant record;
BEGIN
  IF p_tenant IS NULL OR length(p_tenant) < 1 OR length(p_tenant) > 128
     OR p_case IS NULL OR p_case !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR p_next NOT IN ('UNDER_REVIEW','WAITING_FOR_BUYER','RESOLVED','CLOSED')
     OR p_account IS NULL OR p_membership IS NULL OR p_raw_session !~ '^[a-f0-9]{64}$'
  THEN RETURN 'UNAVAILABLE'; END IF;
  SELECT a.id,a.status,a."emailVerifiedAt" INTO v_account
    FROM public."StorvexAccount" a WHERE a.id=p_account FOR UPDATE;
  SELECT s.id,s."isRevoked",s."expiresAt" INTO v_session
    FROM public."StorvexAccountSession" s
   WHERE s."accountId"=p_account AND s."tokenId"=encode(sha256(convert_to(p_raw_session,'UTF8')),'hex') FOR UPDATE;
  SELECT m.id,m.role::text AS role,m.status::text AS status INTO v_member
    FROM public."StorvexBusinessMembership" m
   WHERE m.id=p_membership AND m."tenantId"=p_tenant AND m."accountId"=p_account FOR UPDATE;
  SELECT t.id,t.status::text AS status INTO v_tenant
    FROM public."Tenant" t WHERE t.id=p_tenant FOR UPDATE;
  IF v_account.id IS NULL OR v_account.status <> 'ACTIVE' OR v_account."emailVerifiedAt" IS NULL
     OR v_session.id IS NULL OR v_session."isRevoked" IS DISTINCT FROM false
     OR v_session."expiresAt" <= transaction_timestamp()
     OR v_member.id IS NULL OR v_member.role <> 'OWNER' OR v_member.status <> 'ACTIVE'
     OR v_tenant.id IS NULL OR v_tenant.status <> 'ACTIVE'
  THEN RETURN 'UNAVAILABLE'; END IF;
  SELECT d.id,d.status INTO v_case FROM public."MarketplaceDisputeCase" d
   WHERE d.id=p_case::uuid AND d."tenantId"=p_tenant FOR UPDATE;
  IF v_case.id IS NULL THEN RETURN 'UNAVAILABLE'; END IF;
  UPDATE public."MarketplaceDisputeCase" SET status=p_next,"updatedAt"=transaction_timestamp()
   WHERE id=v_case.id AND "tenantId"=p_tenant AND status=v_case.status;
  IF NOT FOUND THEN RETURN 'UNAVAILABLE'; END IF;
  RETURN p_next;
EXCEPTION WHEN OTHERS THEN RETURN 'UNAVAILABLE';
END;
$web04_operator$;
REVOKE ALL ON FUNCTION public."marketplaceOperatorAdvanceDispute"(text,text,text,text,text,text) FROM PUBLIC;
-- Required installer: NOLOGIN operator owner, no app role membership,
-- SELECT auth/account/session/membership/tenant/case, UPDATE case.status,
-- INSERT dispute events for operator owner; buyer function owner needs INSERT
-- on events under SECURITY INVOKER audit trigger; no table grants to app role.
-- Minimal UPDATE(id) grants for the NOLOGIN function owner are needed by
-- SELECT FOR UPDATE; the runtime application receives EXECUTE only.
-- Lock order: account -> session -> membership -> tenant -> dispute case.
-- pgcrypto/sha256 on PostgreSQL 15 must be checked in exact target environment.
-- Approve a dedicated EXECUTE grant only after concurrent revocation tests.
