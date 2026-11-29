CREATE TABLE public."MarketplaceBuyerEmailQueue" (
 "id" TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL, "requestId" TEXT NOT NULL,
 "customerId" TEXT NOT NULL REFERENCES public."MarketplaceCustomer"("id") ON DELETE CASCADE,
 "eventKey" TEXT NOT NULL, "recipient" TEXT, "subject" TEXT, "bodyText" TEXT, "bodyHtml" TEXT,
 "state" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("state" IN ('PENDING','SENDING','SENT','SUPPRESSED','REVIEW')),
 "attempts" INTEGER NOT NULL DEFAULT 0, "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
 "nextAt" TIMESTAMPTZ NOT NULL DEFAULT now(), "lease" TEXT, "leaseUntil" TIMESTAMPTZ,
 UNIQUE ("tenantId","requestId","eventKey")
);
CREATE INDEX "MarketplaceBuyerEmailQueue_due_idx" ON public."MarketplaceBuyerEmailQueue" ("state","nextAt");
