CREATE TABLE "MarketplaceBuyerPreference" (
  "customerId" TEXT PRIMARY KEY REFERENCES "MarketplaceCustomer"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "orderUpdates" BOOLEAN NOT NULL DEFAULT TRUE,
  "offers" BOOLEAN NOT NULL DEFAULT FALSE,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "MarketplaceBuyerPrivacyRequest" (
  "id" TEXT PRIMARY KEY,
  "customerId" TEXT NOT NULL REFERENCES "MarketplaceCustomer"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('EXPORT','DELETE')),
  "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IN ('PENDING','COMPLETED','REJECTED')),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "MarketplaceBuyerPrivacyRequest_customerId_kind_status_idx" ON "MarketplaceBuyerPrivacyRequest"("customerId","kind","status");
