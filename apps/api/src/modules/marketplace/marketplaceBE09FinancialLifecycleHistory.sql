-- STORVEX / BE-09
-- Append-only financial lifecycle, reconciliation and settlement holds.
-- Review-only, disabled backend-local contract.
-- No live provider authority, payouts or posting grants.

CREATE TABLE public."MarketplaceBE09CaseTransition" (
  "id" text PRIMARY KEY,
  "tenantId" text NOT NULL,
  "caseId" text NOT NULL,
  "eventReference" text NOT NULL,
  "eventType" text NOT NULL CHECK (
    "eventType" IN (
      'DISPUTE_OPENED',
      'DISPUTE_EVIDENCE_SUBMITTED',
      'DISPUTE_WON_REVIEW',
      'DISPUTE_LOST_REVIEW',
      'CHARGEBACK_OPENED',
      'CHARGEBACK_REVERSED_REVIEW',
      'REFUND_REVIEW_OPENED',
      'RECONCILIATION_REVIEW_OPENED'
    )
  ),
  "evidenceReference" text NOT NULL,
  "evidenceVerified" boolean NOT NULL DEFAULT false
    CHECK ("evidenceVerified" = false),
  "accountingPosted" boolean NOT NULL DEFAULT false
    CHECK ("accountingPosted" = false),
  "createdAt" timestamptz NOT NULL DEFAULT transaction_timestamp(),

  CONSTRAINT "BE09_transition_reference_once"
    UNIQUE ("tenantId","eventReference"),

  CONSTRAINT "BE09_transition_case_fkey"
    FOREIGN KEY ("caseId")
    REFERENCES public."MarketplaceBE09FinancialCase"("id")
    ON DELETE RESTRICT
);

CREATE TABLE public."MarketplaceBE09SettlementHold" (
  "id" text PRIMARY KEY,
  "tenantId" text NOT NULL,
  "transactionId" text NOT NULL,
  "caseId" text NOT NULL,
  "holdReference" text NOT NULL,
  "reason" text NOT NULL CHECK (
    "reason" IN (
      'DISPUTE',
      'CHARGEBACK',
      'REFUND_REVIEW',
      'RECONCILIATION_MISMATCH'
    )
  ),
  "createdAt" timestamptz NOT NULL DEFAULT transaction_timestamp(),

  CONSTRAINT "BE09_hold_reference_once"
    UNIQUE ("tenantId","holdReference"),

  CONSTRAINT "BE09_hold_case_once"
    UNIQUE ("caseId"),

  CONSTRAINT "BE09_hold_verified_payment"
    FOREIGN KEY ("transactionId","tenantId")
    REFERENCES public."MarketplaceVerifiedTransaction"
      ("id","tenantId")
    ON DELETE RESTRICT,

  CONSTRAINT "BE09_hold_case"
    FOREIGN KEY ("caseId")
    REFERENCES public."MarketplaceBE09FinancialCase"("id")
    ON DELETE RESTRICT
);

CREATE TABLE public."MarketplaceBE09ReconciliationDecision" (
  "id" text PRIMARY KEY,
  "tenantId" text NOT NULL,
  "provider" text NOT NULL,
  "reference" text NOT NULL,
  "transactionId" text NOT NULL,
  "currency" text NOT NULL CHECK ("currency" = 'RWF'),
  "expectedAmount" bigint NOT NULL
    CHECK ("expectedAmount" >= 0),
  "observedAmount" bigint,
  "status" text NOT NULL CHECK (
    "status" IN (
      'PENDING',
      'MISMATCHED',
      'REVIEW_REQUIRED'
    )
  ),
  "independentlyVerified" boolean NOT NULL DEFAULT false
    CHECK ("independentlyVerified" = false),
  "createdAt" timestamptz NOT NULL DEFAULT transaction_timestamp(),

  CONSTRAINT "BE09_reconciliation_reference_once"
    UNIQUE ("tenantId","provider","reference"),

  CONSTRAINT "BE09_reconciliation_transaction"
    FOREIGN KEY ("transactionId","tenantId")
    REFERENCES public."MarketplaceVerifiedTransaction"
      ("id","tenantId")
    ON DELETE RESTRICT,

  CONSTRAINT "BE09_unverified_reconciliation_not_matched"
    CHECK (
      "status" <> 'MISMATCHED'
      OR "observedAmount" IS NOT NULL
    )
);

-- Tenant integrity must also hold across independently
-- referenced case and transition records.

CREATE UNIQUE INDEX "BE09_case_id_tenant"
ON public."MarketplaceBE09FinancialCase"("id","tenantId");

ALTER TABLE public."MarketplaceBE09CaseTransition"
  ADD CONSTRAINT "BE09_transition_case_tenant"
  FOREIGN KEY ("caseId","tenantId")
  REFERENCES public."MarketplaceBE09FinancialCase"("id","tenantId")
  ON DELETE RESTRICT;

ALTER TABLE public."MarketplaceBE09SettlementHold"
  ADD CONSTRAINT "BE09_hold_case_tenant"
  FOREIGN KEY ("caseId","tenantId")
  REFERENCES public."MarketplaceBE09FinancialCase"("id","tenantId")
  ON DELETE RESTRICT;

-- An additional consistency guard prevents a case belonging
-- to transaction A from holding transaction B's settlement.

CREATE FUNCTION public."marketplaceBE09HoldConsistencyGuard"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $hold$
DECLARE
  v_transaction text;
BEGIN
  SELECT "transactionId"
  INTO v_transaction
  FROM public."MarketplaceBE09FinancialCase"
  WHERE "id" = NEW."caseId"
    AND "tenantId" = NEW."tenantId";

  IF v_transaction IS DISTINCT FROM NEW."transactionId" THEN
    RAISE EXCEPTION 'BE09_HOLD_TRANSACTION_MISMATCH'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END
$hold$;

CREATE TRIGGER "BE09_hold_consistency"
BEFORE INSERT
ON public."MarketplaceBE09SettlementHold"
FOR EACH ROW
EXECUTE FUNCTION public."marketplaceBE09HoldConsistencyGuard"();

-- History is never edited or deleted. Case resolutions,
-- if independently verified later, require a new event.

CREATE FUNCTION public."marketplaceBE09AppendOnlyGuard"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $guard$
BEGIN
  RAISE EXCEPTION 'BE09_APPEND_ONLY_FINANCIAL_HISTORY'
    USING ERRCODE = '23514';
END
$guard$;

CREATE TRIGGER "BE09_transition_append_only"
BEFORE UPDATE OR DELETE
ON public."MarketplaceBE09CaseTransition"
FOR EACH ROW
EXECUTE FUNCTION public."marketplaceBE09AppendOnlyGuard"();

CREATE TRIGGER "BE09_hold_append_only"
BEFORE UPDATE OR DELETE
ON public."MarketplaceBE09SettlementHold"
FOR EACH ROW
EXECUTE FUNCTION public."marketplaceBE09AppendOnlyGuard"();

CREATE TRIGGER "BE09_reconciliation_append_only"
BEFORE UPDATE OR DELETE
ON public."MarketplaceBE09ReconciliationDecision"
FOR EACH ROW
EXECUTE FUNCTION public."marketplaceBE09AppendOnlyGuard"();

-- A hold is permanent at this review stage. Release requires
-- a separately audited and authorized settlement lifecycle.
-- The existing settlement approval lock remains unchanged.

ALTER TABLE public."MarketplaceBE09CaseTransition"
  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceBE09CaseTransition"
  FORCE ROW LEVEL SECURITY;

ALTER TABLE public."MarketplaceBE09SettlementHold"
  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceBE09SettlementHold"
  FORCE ROW LEVEL SECURITY;

ALTER TABLE public."MarketplaceBE09ReconciliationDecision"
  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceBE09ReconciliationDecision"
  FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public."MarketplaceBE09CaseTransition" FROM PUBLIC;
REVOKE ALL ON public."MarketplaceBE09SettlementHold" FROM PUBLIC;
REVOKE ALL ON public."MarketplaceBE09ReconciliationDecision" FROM PUBLIC;

REVOKE ALL ON FUNCTION
  public."marketplaceBE09AppendOnlyGuard"()
FROM PUBLIC;

REVOKE ALL ON FUNCTION
  public."marketplaceBE09HoldConsistencyGuard"()
FROM PUBLIC;

-- No permissive policies, worker grants, public endpoints,
-- provider operations or live financial posting.
