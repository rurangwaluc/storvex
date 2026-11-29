-- CreateEnum
CREATE TYPE "MarketplaceFeedbackStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "MarketplaceProductReview" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "body" TEXT NOT NULL,
    "status" "MarketplaceFeedbackStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketplaceProductReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketplaceProductComment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "status" "MarketplaceFeedbackStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketplaceProductComment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MarketplaceProductReview_tenantId_productId_status_createdA_idx" ON "MarketplaceProductReview"("tenantId", "productId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "MarketplaceProductReview_customerId_createdAt_idx" ON "MarketplaceProductReview"("customerId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "MarketplaceProductReview_productId_customerId_key" ON "MarketplaceProductReview"("productId", "customerId");

-- CreateIndex
CREATE INDEX "MarketplaceProductComment_tenantId_productId_status_created_idx" ON "MarketplaceProductComment"("tenantId", "productId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "MarketplaceProductComment_customerId_createdAt_idx" ON "MarketplaceProductComment"("customerId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Product_id_tenantId_key" ON "Product"("id", "tenantId");

-- AddForeignKey
ALTER TABLE "MarketplaceProductReview" ADD CONSTRAINT "MarketplaceProductReview_productId_tenantId_fkey" FOREIGN KEY ("productId", "tenantId") REFERENCES "Product"("id", "tenantId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketplaceProductReview" ADD CONSTRAINT "MarketplaceProductReview_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "MarketplaceCustomer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketplaceProductComment" ADD CONSTRAINT "MarketplaceProductComment_productId_tenantId_fkey" FOREIGN KEY ("productId", "tenantId") REFERENCES "Product"("id", "tenantId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketplaceProductComment" ADD CONSTRAINT "MarketplaceProductComment_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "MarketplaceCustomer"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- STORVEX / PRODUCT FEEDBACK INTEGRITY
-- These checks are enforced by PostgreSQL,
-- independently of frontend and API validation.

ALTER TABLE "MarketplaceProductReview"
ADD CONSTRAINT "MarketplaceProductReview_rating_range"
CHECK ("rating" BETWEEN 1 AND 5);

ALTER TABLE "MarketplaceProductReview"
ADD CONSTRAINT "MarketplaceProductReview_body_length"
CHECK (
  char_length(btrim("body")) BETWEEN 10 AND 2000
);

ALTER TABLE "MarketplaceProductComment"
ADD CONSTRAINT "MarketplaceProductComment_body_length"
CHECK (
  char_length(btrim("body")) BETWEEN 1 AND 2000
);
