-- STORVEX Marketplace / Protected ledger ownership
-- REVIEW ONLY / NOT A PRISMA MIGRATION
--
-- Preconditions:
-- 1. Dedicated NOLOGIN ledger owner provisioned by
--    approved database administration.
-- 2. Ledger migration reviewed and installed through
--    an approved privileged migration process.
-- 3. No existing grants or privileged dependencies
--    contradict this ownership transfer.
--
-- Do not execute in production without approval.
-- This specification deliberately grants no financial
-- posting capability to an application or payment role.

ALTER TABLE public."MarketplaceLedgerEvent"
  OWNER TO storvex_marketplace_ledger_owner;

ALTER TABLE public."MarketplaceLedgerEntry"
  OWNER TO storvex_marketplace_ledger_owner;

ALTER FUNCTION public."marketplaceLedgerEventGuard"()
  OWNER TO storvex_marketplace_ledger_owner;

ALTER FUNCTION public."marketplaceLedgerEntryGuard"()
  OWNER TO storvex_marketplace_ledger_owner;

REVOKE ALL ON public."MarketplaceLedgerEvent"
  FROM PUBLIC;

REVOKE ALL ON public."MarketplaceLedgerEntry"
  FROM PUBLIC;

REVOKE ALL ON FUNCTION
  public."marketplaceLedgerEventGuard"()
  FROM PUBLIC;

REVOKE ALL ON FUNCTION
  public."marketplaceLedgerEntryGuard"()
  FROM PUBLIC;

ALTER TABLE public."MarketplaceLedgerEvent"
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."MarketplaceLedgerEvent"
  FORCE ROW LEVEL SECURITY;

ALTER TABLE public."MarketplaceLedgerEntry"
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."MarketplaceLedgerEntry"
  FORCE ROW LEVEL SECURITY;

-- Replace the provisional restrictive deny policies
-- with narrowly owner-scoped permissive policies.
-- All other roles receive no matching ledger policy.

DROP POLICY "MarketplaceLedgerEvent_default_deny"
  ON public."MarketplaceLedgerEvent";

DROP POLICY "MarketplaceLedgerEntry_default_deny"
  ON public."MarketplaceLedgerEntry";

CREATE POLICY "MarketplaceLedgerEvent_owner_only"
ON public."MarketplaceLedgerEvent"
AS PERMISSIVE
FOR ALL TO storvex_marketplace_ledger_owner
USING (true)
WITH CHECK (true);

CREATE POLICY "MarketplaceLedgerEntry_owner_only"
ON public."MarketplaceLedgerEntry"
AS PERMISSIVE
FOR ALL TO storvex_marketplace_ledger_owner
USING (true)
WITH CHECK (true);

-- No application-role financial table grants.
-- No SECURITY DEFINER posting operation yet.
-- No payment, commission, refund or payout activation.
