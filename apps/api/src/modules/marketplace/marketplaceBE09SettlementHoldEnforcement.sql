-- BE-09 protected settlement read boundary.
-- The application executor receives no direct table grants.
-- No settlement INSERT, UPDATE or DELETE authority is added.

GRANT SELECT ON public."MarketplaceSettlement"
TO storvex_marketplace_ledger_owner;

GRANT SELECT ON public."MarketplaceSettlementItem"
TO storvex_marketplace_ledger_owner;

GRANT SELECT ON public."MarketplaceBE09SettlementHold"
TO storvex_marketplace_ledger_owner;

-- STORVEX BE-09: safe, isolated settlement hold enforcement.
-- DEVELOPMENT ONLY. Existing settlement approval lock MUST remain in place.
-- Lock the verified payment on both hold creation and settlement modifications.
-- No authorization, provider verification, or live settlement access is granted.
CREATE FUNCTION public."marketplaceBE09SettlementHoldGate"()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $be09$
DECLARE
  v_tx text;
  v_tenant text;
BEGIN
  IF TG_TABLE_NAME='MarketplaceBE09SettlementHold' THEN
    v_tx:=NEW."transactionId";
    v_tenant:=NEW."tenantId";
  ELSIF TG_TABLE_NAME='MarketplaceSettlementItem' THEN
    v_tx:=NEW."transactionId";
    v_tenant:=NEW."tenantId";
  ELSE
    RAISE EXCEPTION 'BE09_UNEXPECTED_HOLD_GATE_TARGET';
  END IF;
  PERFORM 1 FROM public."MarketplaceVerifiedTransaction"
   WHERE "id"=v_tx AND "tenantId"=v_tenant FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'BE09_HOLD_UNKNOWN_TRANSACTION' USING ERRCODE='42501';
  END IF;
  IF TG_TABLE_NAME='MarketplaceSettlementItem' THEN
    IF EXISTS (SELECT 1 FROM public."MarketplaceBE09SettlementHold"
      WHERE "tenantId"=v_tenant AND "transactionId"=v_tx) THEN
      RAISE EXCEPTION 'BE09_SETTLEMENT_BLOCKED_BY_HOLD' USING ERRCODE='23514';
    END IF;
  ELSE
    IF EXISTS (SELECT 1 FROM public."MarketplaceSettlementItem" i
      JOIN public."MarketplaceSettlement" s
        ON s."id"=i."settlementId" AND s."tenantId"=i."tenantId"
      WHERE i."tenantId"=v_tenant AND i."transactionId"=v_tx
        AND s."status" IN ('APPROVED','PROCESSING','COMPLETED')) THEN
      RAISE EXCEPTION 'BE09_HOLD_CONFLICTS_WITH_RELEASED_SETTLEMENT' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $be09$;
ALTER FUNCTION public."marketplaceBE09SettlementHoldGate"()
OWNER TO storvex_marketplace_ledger_owner;
REVOKE ALL ON FUNCTION public."marketplaceBE09SettlementHoldGate"() FROM PUBLIC;
CREATE TRIGGER "BE09_settlement_item_hold_gate"
BEFORE INSERT OR UPDATE OF "tenantId","transactionId","settlementId"
ON public."MarketplaceSettlementItem" FOR EACH ROW
EXECUTE FUNCTION public."marketplaceBE09SettlementHoldGate"();
CREATE TRIGGER "BE09_hold_settlement_gate"
BEFORE INSERT ON public."MarketplaceBE09SettlementHold" FOR EACH ROW
EXECUTE FUNCTION public."marketplaceBE09SettlementHoldGate"();
-- All approvals are additionally guarded below. Existing approval lock remains.
CREATE FUNCTION public."marketplaceBE09SettlementApprovalHoldGate"()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $be09$
DECLARE x record;
BEGIN
 IF NEW."status" IN ('APPROVED','PROCESSING','COMPLETED') THEN
   -- Fixed deterministic lock order prevents deadlocks for multi-item settlements.
   FOR x IN SELECT DISTINCT i."tenantId",i."transactionId"
      FROM public."MarketplaceSettlementItem" i
      WHERE i."tenantId"=NEW."tenantId" AND i."settlementId"=NEW."id"
      ORDER BY i."tenantId",i."transactionId" LOOP
     PERFORM 1 FROM public."MarketplaceVerifiedTransaction"
      WHERE "tenantId"=x."tenantId" AND "id"=x."transactionId" FOR UPDATE;
     IF NOT FOUND THEN
       RAISE EXCEPTION 'BE09_SETTLEMENT_TRANSACTION_MISSING' USING ERRCODE='42501';
     END IF;
     IF EXISTS (SELECT 1 FROM public."MarketplaceBE09SettlementHold"
       WHERE "tenantId"=x."tenantId" AND "transactionId"=x."transactionId") THEN
       RAISE EXCEPTION 'BE09_SETTLEMENT_BLOCKED_BY_HOLD' USING ERRCODE='23514';
     END IF;
   END LOOP;
 END IF;
 RETURN NEW;
END $be09$;
ALTER FUNCTION public."marketplaceBE09SettlementApprovalHoldGate"()
OWNER TO storvex_marketplace_ledger_owner;
REVOKE ALL ON FUNCTION public."marketplaceBE09SettlementApprovalHoldGate"() FROM PUBLIC;
CREATE TRIGGER "BE09_settlement_approval_hold_gate"
BEFORE INSERT OR UPDATE OF "status"
ON public."MarketplaceSettlement" FOR EACH ROW
EXECUTE FUNCTION public."marketplaceBE09SettlementApprovalHoldGate"();
