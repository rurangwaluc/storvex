-- Candidate follow-up migration. Apply only after isolated acceptance and full release review.
-- Composite references prevent cross-tenant manual reservation and event references.
CREATE UNIQUE INDEX IF NOT EXISTS "Branch_tenantId_id_manual_reservation_uq" ON "Branch" ("tenantId", "id");
CREATE UNIQUE INDEX IF NOT EXISTS "Product_tenantId_id_manual_reservation_uq" ON "Product" ("tenantId", "id");
CREATE UNIQUE INDEX IF NOT EXISTS "User_tenantId_id_manual_reservation_uq" ON "User" ("tenantId", "id");
CREATE UNIQUE INDEX IF NOT EXISTS "ManualStockReservation_tenantId_id_uq" ON "ManualStockReservation" ("tenantId", "id");

ALTER TABLE "ManualStockReservation"
  ADD CONSTRAINT "ManualStockReservation_branch_same_tenant_fk"
    FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch" ("tenantId", "id") ON DELETE RESTRICT,
  ADD CONSTRAINT "ManualStockReservation_product_same_tenant_fk"
    FOREIGN KEY ("tenantId", "productId") REFERENCES "Product" ("tenantId", "id") ON DELETE RESTRICT,
  ADD CONSTRAINT "ManualStockReservation_actor_same_tenant_fk"
    FOREIGN KEY ("tenantId", "createdById") REFERENCES "User" ("tenantId", "id") ON DELETE RESTRICT;

ALTER TABLE "ManualStockReservationEvent"
  ADD CONSTRAINT "ManualStockReservationEvent_reservation_same_tenant_fk"
    FOREIGN KEY ("tenantId", "reservationId") REFERENCES "ManualStockReservation" ("tenantId", "id") ON DELETE RESTRICT,
  ADD CONSTRAINT "ManualStockReservationEvent_actor_same_tenant_fk"
    FOREIGN KEY ("tenantId", "actorId") REFERENCES "User" ("tenantId", "id") ON DELETE RESTRICT;

-- Events are immutable even when a caller has UPDATE/DELETE table privileges.
CREATE OR REPLACE FUNCTION "svx_manual_reservation_event_append_only"()
RETURNS trigger LANGUAGE plpgsql AS $svx$
BEGIN
  RAISE EXCEPTION 'Manual reservation events are append-only' USING ERRCODE = '23514';
END;
$svx$;

DROP TRIGGER IF EXISTS "svx_manual_reservation_event_no_mutation" ON "ManualStockReservationEvent";
CREATE TRIGGER "svx_manual_reservation_event_no_mutation"
BEFORE UPDATE OR DELETE ON "ManualStockReservationEvent"
FOR EACH ROW EXECUTE FUNCTION "svx_manual_reservation_event_append_only"();

REVOKE UPDATE, DELETE, TRUNCATE ON "ManualStockReservationEvent" FROM PUBLIC;
