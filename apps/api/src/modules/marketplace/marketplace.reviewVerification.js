"use strict";
const verified=`EXISTS (SELECT 1 FROM "MarketplaceRequestItem" i JOIN "MarketplaceRequest" o ON o.id=i."requestId" JOIN "Sale" s ON s.id=o."saleId" AND s."tenantId"=o."tenantId" WHERE o."tenantId"=r."tenantId" AND o."marketplaceCustomerId"=r."customerId" AND i."productId"=r."productId" AND o.status='COMPLETED' AND o."completedAt"<=r."createdAt" AND s.status='PAID' AND s."finalizedAt" IS NOT NULL AND NOT s."isCancelled" AND NOT s."isDraft" AND s."refundedTotal"=0)`;
module.exports=verified;
