-- STORVEX / BE-11 / IMMUTABLE OPERATIONAL EVIDENCE
-- Isolated PostgreSQL acceptance only.
-- No financial execution or application grants.

CREATE TABLE public."MarketplaceBE11OperationalAudit" (
  "id" text PRIMARY KEY,
  "tenantId" text NOT NULL,
  "actorReference" text NOT NULL,
  "subjectReference" text NOT NULL,
  "eventCode" text NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT transaction_timestamp(),
  UNIQUE ("tenantId", "id"),
  CHECK ("actorReference" ~ '^[A-Za-z0-9_-]{1,100}$'),
  CHECK ("subjectReference" ~ '^[A-Za-z0-9_-]{1,100}$'),
  CHECK ("eventCode" ~ '^BE11_[A-Z_]{3,48}$')
);

CREATE TABLE public."MarketplaceBE11OperationalAlert" (
  "id" text PRIMARY KEY,
  "tenantId" text NOT NULL,
  "subjectReference" text NOT NULL,
  "alertCode" text NOT NULL,
  "severity" text NOT NULL CHECK ("severity" IN ('warning','critical')),
  "createdAt" timestamptz NOT NULL DEFAULT transaction_timestamp(),
  UNIQUE ("tenantId", "id"),
  CHECK ("subjectReference" ~ '^[A-Za-z0-9_-]{1,100}$'),
  CHECK ("alertCode" ~ '^BE11_[A-Z_]{3,48}$')
);

CREATE TRIGGER "be11_operational_audit_immutable"
BEFORE UPDATE OR DELETE
ON public."MarketplaceBE11OperationalAudit"
FOR EACH ROW
EXECUTE FUNCTION public."marketplaceBE11Immutable"();

CREATE TRIGGER "be11_operational_alert_immutable"
BEFORE UPDATE OR DELETE
ON public."MarketplaceBE11OperationalAlert"
FOR EACH ROW
EXECUTE FUNCTION public."marketplaceBE11Immutable"();

ALTER TABLE public."MarketplaceBE11OperationalAudit"
ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."MarketplaceBE11OperationalAudit"
FORCE ROW LEVEL SECURITY;

ALTER TABLE public."MarketplaceBE11OperationalAlert"
ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."MarketplaceBE11OperationalAlert"
FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  public."MarketplaceBE11OperationalAudit",
  public."MarketplaceBE11OperationalAlert"
FROM PUBLIC;

GRANT SELECT, INSERT ON TABLE
  public."MarketplaceBE11OperationalAudit",
  public."MarketplaceBE11OperationalAlert"
TO storvex_marketplace_ledger_owner;

CREATE POLICY "be11_audit_owner_select"
ON public."MarketplaceBE11OperationalAudit"
FOR SELECT TO storvex_marketplace_ledger_owner
USING (true);

CREATE POLICY "be11_audit_owner_insert"
ON public."MarketplaceBE11OperationalAudit"
FOR INSERT TO storvex_marketplace_ledger_owner
WITH CHECK (true);

CREATE POLICY "be11_alert_owner_select"
ON public."MarketplaceBE11OperationalAlert"
FOR SELECT TO storvex_marketplace_ledger_owner
USING (true);

CREATE POLICY "be11_alert_owner_insert"
ON public."MarketplaceBE11OperationalAlert"
FOR INSERT TO storvex_marketplace_ledger_owner
WITH CHECK (true);

-- No HTTP access, provider actions, background retry worker,
-- settlement authority, payment execution or payout grants.


-- BE-11 / ATOMIC, NON-FINANCIAL OPERATIONAL EVIDENCE
-- No HTTP caller, application role or PUBLIC EXECUTE grant.
-- An independently approved observer role may receive EXECUTE.

-- Only the non-login security-definer owner needs these columns.
-- The restricted audit login receives no direct identity-table access.
GRANT SELECT (
  id, "tenantId", role, is_active
) ON public."User"
TO storvex_marketplace_ledger_owner;

GRANT SELECT (
  id, "userId", "tenantId", "tokenId",
  "isRevoked", "expiresAt"
) ON public."UserSession"
TO storvex_marketplace_ledger_owner;

GRANT SELECT (
  id, status
) ON public."Tenant"
TO storvex_marketplace_ledger_owner;

CREATE FUNCTION public."marketplaceBE11AppendOperationalEvidence"(
  p_audit_id text,
  p_tenant text,
  p_actor text,
  p_session text,
  p_token text,
  p_subject text,
  p_event_code text,
  p_alert_id text,
  p_alert_code text,
  p_severity text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fn$
BEGIN
  IF p_audit_id IS NULL
     OR p_audit_id !~ '^[A-Za-z0-9_-]{1,100}$'
     OR p_tenant IS NULL
     OR p_tenant !~ '^[A-Za-z0-9_-]{1,100}$'
     OR p_actor IS NULL
     OR p_actor !~ '^[A-Za-z0-9_-]{1,100}$'
     OR p_session IS NULL
     OR p_session !~ '^[A-Za-z0-9_-]{1,100}$'
     OR p_token IS NULL
     OR p_token !~ '^[A-Za-z0-9_-]{1,100}$'
     OR p_subject IS NULL
     OR p_subject !~ '^[A-Za-z0-9_-]{1,100}$'
     OR p_event_code IS NULL
     OR p_event_code !~ '^BE11_[A-Z_]{3,48}$'
  THEN
    RAISE EXCEPTION 'BE11_EVIDENCE_INVALID'
      USING ERRCODE='22023';
  END IF;

  -- Evidence recording is limited to authenticated report reads.
  -- The account, session and tenant must still be authorized
  -- at the moment PostgreSQL accepts the audit event.
  IF p_event_code <> 'BE11_REPORT_READ'
     OR p_subject <> 'report'
     OR NOT EXISTS (
       SELECT 1
       FROM public."User" u
       JOIN public."UserSession" sess
         ON sess."userId" = u.id
        AND sess."tenantId" = u."tenantId"
       JOIN public."Tenant" tenant
         ON tenant.id = u."tenantId"
       WHERE u.id = p_actor
         AND u."tenantId" = p_tenant
         AND u.role::text = 'OWNER'
         AND u.is_active = true
         AND sess.id = p_session
         AND sess."tokenId" = p_token
         AND sess."isRevoked" = false
         AND sess."expiresAt" > transaction_timestamp()
         AND tenant.status::text = 'ACTIVE'
     )
  THEN
    RAISE EXCEPTION 'BE11_EVIDENCE_ACTOR_DENIED'
      USING ERRCODE='42501';
  END IF;

  IF (p_alert_id IS NULL AND p_alert_code IS NOT NULL)
     OR (p_alert_id IS NOT NULL AND p_alert_code IS NULL)
     OR (p_alert_id IS NULL AND p_severity IS NOT NULL)
     OR (p_alert_id IS NOT NULL AND p_severity IS NULL)
  THEN
    RAISE EXCEPTION 'BE11_ALERT_PAIR_INVALID'
      USING ERRCODE='22023';
  END IF;

  IF p_alert_id IS NOT NULL AND (
       p_alert_id !~ '^[A-Za-z0-9_-]{1,100}$'
       OR p_alert_code NOT IN (
         'BE11_RECONCILIATION_MISMATCH',
         'BE11_REVIEW_OVERDUE',
         'BE11_RETRY_EXHAUSTED'
       )
       OR p_severity NOT IN ('warning','critical')
       OR (
         p_alert_code='BE11_RECONCILIATION_MISMATCH'
         AND p_severity<>'critical'
       )
       OR (
         p_alert_code<>'BE11_RECONCILIATION_MISMATCH'
         AND p_severity<>'warning'
       )
     )
  THEN
    RAISE EXCEPTION 'BE11_ALERT_INVALID'
      USING ERRCODE='22023';
  END IF;

  INSERT INTO public."MarketplaceBE11OperationalAudit"(
    "id","tenantId","actorReference",
    "subjectReference","eventCode"
  )
  VALUES (
    p_audit_id,p_tenant,p_actor,p_subject,p_event_code
  );

  IF p_alert_id IS NOT NULL THEN
    INSERT INTO public."MarketplaceBE11OperationalAlert"(
      "id","tenantId","subjectReference","alertCode","severity"
    )
    VALUES (
      p_alert_id,p_tenant,p_subject,p_alert_code,p_severity
    );
  END IF;
END
$fn$;

ALTER FUNCTION
  public."marketplaceBE11AppendOperationalEvidence"(
    text,text,text,text,text,text,text,text,text,text
  )
OWNER TO storvex_marketplace_ledger_owner;

REVOKE ALL ON FUNCTION
  public."marketplaceBE11AppendOperationalEvidence"(
    text,text,text,text,text,text,text,text,text,text
  )
FROM PUBLIC;

-- No direct table grants, financial execution or worker activation.
