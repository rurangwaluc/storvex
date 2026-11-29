CREATE TABLE "MarketplaceReviewReply" (
 "reviewId" TEXT PRIMARY KEY REFERENCES "MarketplaceProductReview"(id) ON DELETE CASCADE ON UPDATE CASCADE,
 body TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 500),
 "authorId" TEXT NOT NULL,
 "reviewUpdatedAt" TIMESTAMP(3) NOT NULL,
 "updatedAt" TIMESTAMP(3) NOT NULL
);
