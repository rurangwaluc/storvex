-- WEB-04 REVIEW PROPOSAL ONLY: NOT AN APPROVED MIGRATION OR A CASE-CREATION API.
-- Do not install outside a separately approved isolated integration cluster.
-- Provisioning the authoritative case lifecycle, ownership verification and immutable
-- audit writes requires separate backend acceptance. This function is read-only.
-- Grants/owner are never assigned by this review-only SQL; a separate verified
-- installer must create a dedicated NOLOGIN owner and grant EXECUTE only to the
-- verified application role. Never expose direct case-table SELECT to that role.
CREATE TABLE public."MarketplaceDisputeCase" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenantId" text NOT NULL,
  "requestId" text NOT NULL,
  status text NOT NULL CHECK (status IN ('OPEN','UNDER_REVIEW','WAITING_FOR_BUYER','RESOLVED','CLOSED')),
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "MarketplaceDisputeCase_request_tenant_unique" UNIQUE ("requestId", "tenantId"),
  CONSTRAINT "MarketplaceDisputeCase_request_tenant_fk" FOREIGN KEY ("requestId", "tenantId")
    REFERENCES public."MarketplaceRequest"(id, "tenantId") ON DELETE RESTRICT
);
CREATE INDEX "MarketplaceDisputeCase_tenant_idx" ON public."MarketplaceDisputeCase"("tenantId", "requestId");
ALTER TABLE public."MarketplaceDisputeCase" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceDisputeCase" FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public."MarketplaceDisputeCase" FROM PUBLIC;

CREATE FUNCTION public."marketplaceBuyerDisputeProgressByTrackingToken"(p_token text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = pg_catalog, pg_temp
AS $web04_dispute$
DECLARE
  v_order record;
  v_count bigint;
  v_status text;
BEGIN
  IF p_token IS NULL OR length(p_token) < 20 OR length(p_token) > 240
    OR p_token !~ '^[A-Za-z0-9_-]+$' THEN RETURN 'UNAVAILABLE'; END IF;
  SELECT r.id, r."tenantId" INTO v_order
    FROM public."MarketplaceRequest" r WHERE r."trackingToken"=p_token;
  IF NOT FOUND OR v_order."tenantId" IS NULL THEN RETURN 'UNAVAILABLE'; END IF;
  SELECT count(*) INTO v_count FROM public."MarketplaceDisputeCase" d
    WHERE d."tenantId"=v_order."tenantId" AND d."requestId"=v_order.id;
  IF v_count=0 THEN RETURN 'NONE_RECORDED'; END IF;
  IF v_count<>1 THEN RETURN 'UNAVAILABLE'; END IF;
  SELECT d.status INTO v_status FROM public."MarketplaceDisputeCase" d
    WHERE d."tenantId"=v_order."tenantId" AND d."requestId"=v_order.id;
  IF v_status IN ('OPEN','UNDER_REVIEW','WAITING_FOR_BUYER','RESOLVED','CLOSED')
    THEN RETURN v_status; END IF;
  RETURN 'UNAVAILABLE';
EXCEPTION WHEN OTHERS THEN RETURN 'UNAVAILABLE';
END;
$web04_dispute$;
REVOKE ALL ON FUNCTION public."marketplaceBuyerDisputeProgressByTrackingToken"(text) FROM PUBLIC;
