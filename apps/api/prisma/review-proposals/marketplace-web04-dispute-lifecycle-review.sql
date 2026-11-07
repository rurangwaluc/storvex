-- STORVEX WEB-04 REVIEW ONLY: additional dispute lifecycle contract.
-- DEPENDENCY: marketplace-web04-dispute-progress-review.sql must be applied first.
-- DO NOT apply in a shared/production database. No live financial operations.
-- Dedicated integration grants must be approved independently.
CREATE TABLE public."MarketplaceDisputeEvent" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "caseId" uuid NOT NULL REFERENCES public."MarketplaceDisputeCase"(id) ON DELETE RESTRICT,
  "tenantId" text NOT NULL,
  "fromStatus" text,
  "toStatus" text NOT NULL CHECK ("toStatus" IN ('OPEN','UNDER_REVIEW','WAITING_FOR_BUYER','RESOLVED','CLOSED')),
  "actorType" text NOT NULL CHECK ("actorType" IN ('BUYER','AUTHORIZED_OPERATOR')),
  "reasonCode" text CHECK ("reasonCode" IN ('DELIVERY_ISSUE','ITEM_ISSUE','PAYMENT_ISSUE','OTHER')),
  "occurredAt" timestamptz NOT NULL DEFAULT transaction_timestamp()
);
CREATE INDEX "MarketplaceDisputeEvent_case_time_idx" ON public."MarketplaceDisputeEvent"("caseId","occurredAt","id");
ALTER TABLE public."MarketplaceDisputeEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceDisputeEvent" FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public."MarketplaceDisputeEvent" FROM PUBLIC;

-- Case creation and immutable audit event are committed in the same transaction.
CREATE FUNCTION public."marketplaceDisputeAuditInsert"()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $web04_audit$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public."MarketplaceDisputeEvent"("caseId","tenantId","toStatus","actorType","reasonCode")
    VALUES(NEW.id, NEW."tenantId", NEW.status, 'BUYER', NEW."reasonCode");
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.id IS DISTINCT FROM NEW.id OR OLD."tenantId" IS DISTINCT FROM NEW."tenantId"
       OR OLD."requestId" IS DISTINCT FROM NEW."requestId"
       OR OLD."reasonCode" IS DISTINCT FROM NEW."reasonCode" THEN
      RAISE EXCEPTION 'DISPUTE_IMMUTABLE_IDENTITY';
    END IF;
    IF OLD.status IS DISTINCT FROM NEW.status THEN
      -- Never trust unverified operator transitions: status changes remain blocked.
      RAISE EXCEPTION 'DISPUTE_OPERATOR_TRANSITION_NOT_AUTHORIZED';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'DISPUTE_OPERATION_NOT_ALLOWED';
END;
$web04_audit$;
REVOKE ALL ON FUNCTION public."marketplaceDisputeAuditInsert"() FROM PUBLIC;

ALTER TABLE public."MarketplaceDisputeCase"
  ADD COLUMN "reasonCode" text CHECK ("reasonCode" IN ('DELIVERY_ISSUE','ITEM_ISSUE','PAYMENT_ISSUE','OTHER'));
CREATE TRIGGER "marketplaceDisputeAuditInsertTrigger"
  AFTER INSERT OR UPDATE ON public."MarketplaceDisputeCase"
  FOR EACH ROW EXECUTE FUNCTION public."marketplaceDisputeAuditInsert"();

-- Deny UPDATE/DELETE even to direct table grantees; only a separately reviewed
-- controlled migration may alter history. Not an append-only guarantee against DBA.
CREATE FUNCTION public."marketplaceDisputeHistoryImmutable"()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $web04_no_history_mutation$
BEGIN RAISE EXCEPTION 'DISPUTE_HISTORY_IMMUTABLE'; END;
$web04_no_history_mutation$;
CREATE TRIGGER "marketplaceDisputeHistoryImmutableTrigger"
  BEFORE UPDATE OR DELETE ON public."MarketplaceDisputeEvent"
  FOR EACH ROW EXECUTE FUNCTION public."marketplaceDisputeHistoryImmutable"();
REVOKE ALL ON FUNCTION public."marketplaceDisputeHistoryImmutable"() FROM PUBLIC;

-- Only callable by a trusted app role after an independently approved grant.
-- p_customer_id MUST come from verified server-side customer session, NEVER body.
CREATE FUNCTION public."marketplaceBuyerOpenDispute"(
  p_order_id text, p_customer_id text, p_reason text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $web04_open$
DECLARE v_order record; v_status text;
BEGIN
  IF p_order_id IS NULL OR p_order_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR p_customer_id IS NULL OR length(btrim(p_customer_id)) < 1
     OR p_reason IS NULL OR p_reason NOT IN ('DELIVERY_ISSUE','ITEM_ISSUE','PAYMENT_ISSUE','OTHER') THEN
    RETURN 'UNAVAILABLE';
  END IF;
  SELECT r.id,r."tenantId",r."marketplaceCustomerId" INTO v_order
    FROM public."MarketplaceRequest" r WHERE r.id=p_order_id;
  IF NOT FOUND OR v_order."marketplaceCustomerId" IS DISTINCT FROM p_customer_id THEN
    RETURN 'UNAVAILABLE';
  END IF;
  INSERT INTO public."MarketplaceDisputeCase"("tenantId","requestId",status,"reasonCode")
  SELECT r."tenantId", r.id, 'OPEN', p_reason
    FROM public."MarketplaceRequest" r
   WHERE r.id=p_order_id AND r."marketplaceCustomerId"=p_customer_id
  ON CONFLICT ("requestId","tenantId") DO NOTHING;
  SELECT d.status INTO v_status FROM public."MarketplaceDisputeCase" d
    WHERE d."tenantId"=v_order."tenantId" AND d."requestId"=v_order.id;
  IF v_status IN ('OPEN','UNDER_REVIEW','WAITING_FOR_BUYER','RESOLVED','CLOSED') THEN RETURN v_status; END IF;
  RETURN 'UNAVAILABLE';
EXCEPTION WHEN OTHERS THEN RETURN 'UNAVAILABLE';
END;
$web04_open$;
REVOKE ALL ON FUNCTION public."marketplaceBuyerOpenDispute"(text,text,text) FROM PUBLIC;
-- INSTALLER REQUIREMENTS: assign functions to dedicated NOLOGIN owner,
-- grant only SELECT on MarketplaceRequest, SELECT+INSERT on MarketplaceDisputeCase,
-- INSERT on MarketplaceDisputeEvent, and explicitly EXECUTE on buyer-open function
-- to dedicated authenticated app DB role. Do NOT grant any direct table privileges.
-- Do NOT grant buyer app role EXECUTE on audit or operator procedures.
