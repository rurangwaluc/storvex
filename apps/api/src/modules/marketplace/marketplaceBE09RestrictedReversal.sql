-- STORVEX BE-09 / RESTRICTED REVERSAL EXECUTOR
-- Not a production migration.
-- No live refund request, Flutterwave call or payment collection.
--
-- Provider verification is NOT implemented here.
-- Only a separately authorized database administrator can
-- insert the evidence fixture during isolated acceptance.
-- Production evidence ingestion and credential custody are
-- separate mandatory gates.

DO $role$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'storvex_marketplace_ledger_owner'
      AND NOT rolcanlogin
      AND NOT rolsuper
      AND NOT rolbypassrls
      AND NOT rolcreaterole
      AND NOT rolcreatedb
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'be08_restricted_executor'
      AND NOT rolcanlogin
      AND NOT rolsuper
      AND NOT rolbypassrls
      AND NOT rolcreaterole
      AND NOT rolcreatedb
  ) THEN
    RAISE EXCEPTION 'BE09_PROTECTED_ROLES_REQUIRED';
  END IF;
END
$role$;

-- Immutable evidence imported from a separate trusted boundary.
-- This script deliberately creates no provider evidence writer.

CREATE TABLE public."MarketplaceBE09VerifiedRefundEvidence" (
  "id" text PRIMARY KEY,
  "tenantId" text NOT NULL,
  "transactionId" text NOT NULL,
  "reservationId" text NOT NULL,
  "provider" text NOT NULL
    CHECK ("provider" = 'FLUTTERWAVE'),
  "providerRefundId" text NOT NULL,
  "amount" bigint NOT NULL CHECK ("amount" > 0),
  "currency" text NOT NULL CHECK ("currency" = 'RWF'),
  "verifiedAt" timestamptz NOT NULL,
  "evidence" jsonb NOT NULL,
  "createdAt" timestamptz NOT NULL
    DEFAULT transaction_timestamp(),

  UNIQUE ("provider","providerRefundId"),
  UNIQUE ("tenantId","reservationId"),

  FOREIGN KEY ("transactionId","tenantId")
  REFERENCES public."MarketplaceVerifiedTransaction"("id","tenantId")
  ON DELETE RESTRICT,

  FOREIGN KEY ("reservationId")
  REFERENCES public."MarketplaceBE09RefundReservation"("id")
  ON DELETE RESTRICT
);

CREATE FUNCTION public."marketplaceBE09EvidenceImmutable"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path=pg_catalog,pg_temp
AS $guard$
BEGIN
  RAISE EXCEPTION 'BE09_VERIFIED_REFUND_IMMUTABLE'
    USING ERRCODE='23514';
END
$guard$;

CREATE TRIGGER "BE09_evidence_immutable"
BEFORE UPDATE OR DELETE
ON public."MarketplaceBE09VerifiedRefundEvidence"
FOR EACH ROW
EXECUTE FUNCTION public."marketplaceBE09EvidenceImmutable"();

REVOKE ALL ON FUNCTION
  public."marketplaceBE09EvidenceImmutable"()
FROM PUBLIC;

ALTER TABLE public."MarketplaceBE09VerifiedRefundEvidence"
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."MarketplaceBE09VerifiedRefundEvidence"
  FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public."MarketplaceBE09VerifiedRefundEvidence"
FROM PUBLIC;

-- The protected owner can read immutable evidence and
-- reservations. It cannot insert provider evidence.

GRANT SELECT ON public."MarketplaceBE09VerifiedRefundEvidence"
TO storvex_marketplace_ledger_owner;

GRANT SELECT ON public."MarketplaceBE09RefundReservation"
TO storvex_marketplace_ledger_owner;

-- Required for the settlement exclusion check.
-- Read-only; no settlement write authority is granted.
GRANT SELECT ON public."MarketplaceSettlementItem"
TO storvex_marketplace_ledger_owner;


CREATE POLICY "BE09_evidence_owner_read"
ON public."MarketplaceBE09VerifiedRefundEvidence"
FOR SELECT TO storvex_marketplace_ledger_owner
USING (true);

CREATE POLICY "BE09_reservation_owner_read"
ON public."MarketplaceBE09RefundReservation"
FOR SELECT TO storvex_marketplace_ledger_owner
USING (true);

-- Ledger event/entry write authority is inherited from
-- the previously verified BE-08 protected ledger owner.

CREATE FUNCTION public."marketplaceBE09PostVerifiedReversal"(
  p_tenant text,
  p_evidence text
)
RETURNS TABLE (
  disposition text,
  ledger_event_id text,
  reversed_amount bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,pg_temp
AS $fn$
DECLARE
  e record;
  r record;
  v record;
  original_event record;
  existing_event record;
  original_seller numeric;
  original_commission numeric;
  previous_gross numeric;
  previous_commission numeric;
  cumulative_commission numeric;
  commission_part numeric;
  seller_part numeric;
  journal_id text;
  dr_total numeric;
  cr_total numeric;
BEGIN
  IF p_tenant IS NULL
    OR p_tenant !~ '^[A-Za-z0-9_-]{1,100}$'
    OR p_evidence IS NULL
    OR p_evidence !~ '^[A-Za-z0-9_-]{1,100}$'
  THEN
    RAISE EXCEPTION 'BE09_INVALID_EXECUTION_INPUT'
      USING ERRCODE='22023';
  END IF;

  SELECT *
  INTO e
  FROM public."MarketplaceBE09VerifiedRefundEvidence"
  WHERE "id"=p_evidence
    AND "tenantId"=p_tenant;

  IF NOT FOUND
     OR e."provider"<>'FLUTTERWAVE'
     OR e."verifiedAt" IS NULL
     OR e."amount"<=0
     OR e."currency"<>'RWF'
  THEN
    RAISE EXCEPTION 'BE09_VERIFIED_REFUND_REQUIRED'
      USING ERRCODE='42501';
  END IF;

  -- One transaction-wide lock serializes partial reversals.
  PERFORM pg_advisory_xact_lock(
    hashtextextended(
      'be09:reversal:'||e."transactionId",0
    )
  );

  SELECT *
  INTO v
  FROM public."MarketplaceVerifiedTransaction"
  WHERE "id"=e."transactionId"
    AND "tenantId"=p_tenant
  FOR UPDATE;

  IF NOT FOUND OR v."amount"<=0
     OR v."currency"<>'RWF'
     OR v."provider"<>'FLUTTERWAVE'
  THEN
    RAISE EXCEPTION 'BE09_ORIGINAL_PAYMENT_REQUIRED'
      USING ERRCODE='42501';
  END IF;

  SELECT *
  INTO r
  FROM public."MarketplaceBE09RefundReservation"
  WHERE "id"=e."reservationId"
    AND "tenantId"=p_tenant
    AND "transactionId"=v."id";

  IF NOT FOUND
     OR r."amount"<>e."amount"
     OR r."currency"<>e."currency"
  THEN
    RAISE EXCEPTION 'BE09_REFUND_RESERVATION_MISMATCH'
      USING ERRCODE='42501';
  END IF;

  -- Posted original allocation is mandatory.
  SELECT *
  INTO original_event
  FROM public."MarketplaceLedgerEvent"
  WHERE "tenantId"=p_tenant
    AND "verifiedTransactionId"=v."id"
    AND "eventType"='PLATFORM_PAYMENT_ALLOCATION'
    AND "status"='POSTED';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'BE09_POSTED_ORIGINAL_REQUIRED'
      USING ERRCODE='42501';
  END IF;

  SELECT
    COALESCE(SUM("amount") FILTER (
      WHERE "side"='CREDIT'
      AND "accountCode"='SELLER_PAYABLE_PENDING'
    ),0),
    COALESCE(SUM("amount") FILTER (
      WHERE "side"='CREDIT'
      AND "accountCode"='PLATFORM_COMMISSION_PENDING'
    ),0)
  INTO original_seller,original_commission
  FROM public."MarketplaceLedgerEntry"
  WHERE "eventId"=original_event."id"
    AND "tenantId"=p_tenant;

  IF original_seller + original_commission <> v."amount" THEN
    RAISE EXCEPTION 'BE09_ORIGINAL_ALLOCATION_MISMATCH'
      USING ERRCODE='23514';
  END IF;

  journal_id:='be09_rev_'||e."id";

  SELECT *
  INTO existing_event
  FROM public."MarketplaceLedgerEvent"
  WHERE "tenantId"=p_tenant
    AND "eventReference"='refund_'||e."id";

  IF FOUND THEN
    IF existing_event."id"<>journal_id
      OR existing_event."status"<>'POSTED'
      OR existing_event."eventType"<>'VERIFIED_REFUND_REVERSAL'
      OR existing_event."sourceSnapshot"->>'evidenceId'<>e."id"
      OR existing_event."sourceSnapshot"->>'amount'<>e."amount"::text
    THEN
      RAISE EXCEPTION 'BE09_REVERSAL_REFERENCE_CONFLICT'
        USING ERRCODE='23505';
    END IF;

    SELECT
      COALESCE(SUM("amount") FILTER (
        WHERE "side"='DEBIT'
      ),0),
      COALESCE(SUM("amount") FILTER (
        WHERE "side"='CREDIT'
      ),0)
    INTO dr_total,cr_total
    FROM public."MarketplaceLedgerEntry"
    WHERE "eventId"=existing_event."id"
      AND "tenantId"=p_tenant;

    IF dr_total<>e."amount" OR cr_total<>e."amount" THEN
      RAISE EXCEPTION 'BE09_EXISTING_REVERSAL_UNBALANCED'
        USING ERRCODE='23514';
    END IF;

    RETURN QUERY SELECT
      'DUPLICATE'::text,journal_id,e."amount";
    RETURN;
  END IF;

  SELECT
    COALESCE(SUM((x."sourceSnapshot"->>'amount')::numeric),0),
    COALESCE(SUM(
      (x."sourceSnapshot"->>'commissionReversal')::numeric
    ),0)
  INTO previous_gross,previous_commission
  FROM public."MarketplaceLedgerEvent" x
  WHERE x."tenantId"=p_tenant
    AND x."requestId"=original_event."requestId"
    AND x."eventType"='VERIFIED_REFUND_REVERSAL'
    AND x."status"='POSTED'
    AND x."sourceSnapshot"->>'originalTransactionId'=v."id";

  IF previous_gross<0
     OR previous_gross+e."amount">v."amount"
  THEN
    RAISE EXCEPTION 'BE09_REVERSAL_EXCEEDS_PAYMENT'
      USING ERRCODE='23514';
  END IF;

  -- Cumulative allocation avoids repeated rounding drift.
  cumulative_commission:=floor(
    (
      original_commission*
      (previous_gross+e."amount")
      +v."amount"/2
    )/v."amount"
  );

  commission_part:=cumulative_commission-previous_commission;
  seller_part:=e."amount"-commission_part;

  IF commission_part<0 OR seller_part<0
     OR commission_part+seller_part<>e."amount"
     OR cumulative_commission>original_commission
  THEN
    RAISE EXCEPTION 'BE09_REVERSAL_ALLOCATION_INVALID'
      USING ERRCODE='23514';
  END IF;

  -- Settled seller liability requires manual handling;
  -- it must never be silently reversed as pending payable.
  IF EXISTS (
    SELECT 1
    FROM public."MarketplaceSettlementItem"
    WHERE "tenantId"=p_tenant
      AND "transactionId"=v."id"
  ) THEN
    RAISE EXCEPTION 'BE09_SETTLEMENT_REVIEW_REQUIRED'
      USING ERRCODE='42501';
  END IF;

  INSERT INTO public."MarketplaceLedgerEvent" (
    "id","tenantId","requestId",
    "eventReference","eventType",
    "countryCode","currency",
    "sourceSnapshot","status"
  )
  VALUES (
    journal_id,p_tenant,original_event."requestId",
    'refund_'||e."id",
    'VERIFIED_REFUND_REVERSAL',
    'RW','RWF',
    jsonb_build_object(
      'originalTransactionId',v."id",
      'evidenceId',e."id",
      'reservationId',r."id",
      'amount',e."amount"::text,
      'sellerReversal',seller_part::bigint::text,
      'commissionReversal',commission_part::bigint::text,
      'originalEventId',original_event."id"
    ),
    'DRAFT'
  );

  IF seller_part>0 THEN
    INSERT INTO public."MarketplaceLedgerEntry" (
      "id","eventId","tenantId",
      "accountCode","side","amount"
    )
    VALUES (
      journal_id||'_seller',journal_id,p_tenant,
      'SELLER_PAYABLE_PENDING','DEBIT',seller_part::bigint
    );
  END IF;

  IF commission_part>0 THEN
    INSERT INTO public."MarketplaceLedgerEntry" (
      "id","eventId","tenantId",
      "accountCode","side","amount"
    )
    VALUES (
      journal_id||'_commission',journal_id,p_tenant,
      'PLATFORM_COMMISSION_PENDING',
      'DEBIT',commission_part::bigint
    );
  END IF;

  INSERT INTO public."MarketplaceLedgerEntry" (
    "id","eventId","tenantId",
    "accountCode","side","amount"
  )
  VALUES (
    journal_id||'_processor',journal_id,p_tenant,
    'PROCESSOR_RECEIVABLE','CREDIT',e."amount"
  );

  SELECT
    COALESCE(SUM("amount") FILTER (
      WHERE "side"='DEBIT'
    ),0),
    COALESCE(SUM("amount") FILTER (
      WHERE "side"='CREDIT'
    ),0)
  INTO dr_total,cr_total
  FROM public."MarketplaceLedgerEntry"
  WHERE "eventId"=journal_id AND "tenantId"=p_tenant;

  IF dr_total<>e."amount" OR cr_total<>e."amount" THEN
    RAISE EXCEPTION 'BE09_REVERSAL_JOURNAL_UNBALANCED'
      USING ERRCODE='23514';
  END IF;

  UPDATE public."MarketplaceLedgerEvent"
  SET "status"='POSTED',
      "postedAt"=transaction_timestamp()
  WHERE "id"=journal_id
    AND "tenantId"=p_tenant
    AND "status"='DRAFT';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'BE09_REVERSAL_POSTING_FAILED'
      USING ERRCODE='23514';
  END IF;

  RETURN QUERY SELECT
    'NEW'::text,journal_id,e."amount";
END
$fn$;

ALTER FUNCTION
 public."marketplaceBE09PostVerifiedReversal"(text,text)
OWNER TO storvex_marketplace_ledger_owner;

REVOKE ALL ON FUNCTION
 public."marketplaceBE09PostVerifiedReversal"(text,text)
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
 public."marketplaceBE09PostVerifiedReversal"(text,text)
TO be08_restricted_executor;

-- No LOGIN roles are created.
-- No provider verification writer or API route is enabled.
-- No production installation authorization.
