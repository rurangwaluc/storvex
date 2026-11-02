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
