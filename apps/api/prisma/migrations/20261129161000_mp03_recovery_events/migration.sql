BEGIN;
CREATE TABLE public."MarketplaceOrderRecoveryEvent" (
 "id" text PRIMARY KEY,
 "tenantId" text NOT NULL,
 "requestId" text NOT NULL,
 "actorId" text NOT NULL,
 "kind" text NOT NULL CHECK ("kind" IN ('SELLER_CANCELLED','REOPENED')),
 "reason" text,
 "cancelledAt" timestamp(3) NOT NULL,
 "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "MPRecovery_request_fk" FOREIGN KEY ("requestId","tenantId") REFERENCES public."MarketplaceRequest" ("id","tenantId") ON DELETE RESTRICT,
 CONSTRAINT "MPRecovery_reason" CHECK ("kind" <> 'REOPENED' OR ("reason" IS NOT NULL AND char_length("reason") BETWEEN 5 AND 500)),
 UNIQUE ("tenantId","requestId","kind","cancelledAt")
);
COMMIT;
