-- Additive, tenant-owned settings. Existing seller profile, payment and stock tables are untouched.
CREATE TABLE public."MarketplaceStoreSettings" (
  "tenantId" TEXT NOT NULL PRIMARY KEY REFERENCES public."MarketplaceSellerProfile"("tenantId") ON DELETE CASCADE ON UPDATE CASCADE,
  "configuration" JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof("configuration") = 'object'),
  "coverKey" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- A tenant-scoped, at-most-once email dispatch record. No payment or order state authority.
CREATE TABLE public."MarketplaceStoreEmailDispatch" (
  "tenantId" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "eventKey" TEXT NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'SENDING' CHECK ("state" IN ('SENDING','SENT','FAILED')),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("tenantId","requestId","eventKey"),
  FOREIGN KEY ("requestId","tenantId") REFERENCES public."MarketplaceRequest"("id","tenantId") ON DELETE CASCADE ON UPDATE CASCADE
);
