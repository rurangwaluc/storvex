-- STORVEX_MANUAL_RESERVATION_V1 — dedicated custody of voluntary manual holds.
-- This migration is staged only. Do not execute against live databases without clone acceptance.
CREATE TABLE "ManualStockReservation" (
  "id" TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL CHECK ("quantity">0),
  "releasedQuantity" INTEGER NOT NULL DEFAULT 0 CHECK ("releasedQuantity">=0 AND "releasedQuantity"<="quantity"),
  "reason" TEXT NOT NULL CHECK (length("reason") BETWEEN 3 AND 300),
  "createdById" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ManualStockReservation_tenant_request_key" UNIQUE ("tenantId","requestId"),
  CONSTRAINT "ManualStockReservation_tenant_fk" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT,
  CONSTRAINT "ManualStockReservation_branch_fk" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT,
  CONSTRAINT "ManualStockReservation_product_fk" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT,
  CONSTRAINT "ManualStockReservation_actor_fk" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT
);
CREATE INDEX "ManualStockReservation_product_branch_idx" ON "ManualStockReservation"("tenantId","branchId","productId","createdAt" DESC);
CREATE TABLE "ManualStockReservationEvent" (
  "id" TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "reservationId" TEXT NOT NULL REFERENCES "ManualStockReservation"("id") ON DELETE RESTRICT,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('RESERVE','RELEASE')),
  "quantity" INTEGER NOT NULL CHECK ("quantity">0),
  "actorId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT,
  "requestId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ManualStockReservationEvent_tenant_request_key" UNIQUE ("tenantId","requestId")
);
CREATE INDEX "ManualStockReservationEvent_reservation_idx" ON "ManualStockReservationEvent"("tenantId","reservationId","createdAt");
