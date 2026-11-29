"use strict";

const prisma = require("../../config/database");
const {
  getPublicProduct,
} = require("./marketplace.public.service");
const {
  validateReview,
  validateComment,
  parsePagination,
  requireCustomerIdentity,
} = require("./marketplace.productFeedback.validation");

function failure(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

function feedbackEnabled() {
  return process.env.MARKETPLACE_PRODUCT_FEEDBACK_ENABLED === "true";
}

function assertEnabled() {
  if (!feedbackEnabled()) {
    throw failure(
      503,
      "MARKETPLACE_FEEDBACK_NOT_ENABLED",
      "Product feedback is not available yet.",
    );
  }
}

function safeSlug(value) {
  return typeof value === "string" &&
    value.length >= 1 &&
    value.length <= 120 &&
    !/[\u0000-\u001f\u007f]/.test(value) &&
    value.trim() === value;
}

function createProductFeedbackService({
  db = prisma,
  publicProduct = getPublicProduct,
} = {}) {
  async function resolveProduct(storeSlug, productSlug) {
    if (!safeSlug(storeSlug) || !safeSlug(productSlug)) {
      throw failure(404, "FEEDBACK_PRODUCT_NOT_FOUND", "Product not found.");
    }

    // Use the existing public product visibility boundary.
    const visible = await publicProduct(storeSlug, productSlug);

    if (!visible) {
      throw failure(404, "FEEDBACK_PRODUCT_NOT_FOUND", "Product not found.");
    }

    // Resolve tenant identity exclusively from the database.
    const seller = await db.marketplaceSellerProfile.findFirst({
      where: {
        publicSlug: storeSlug,
        marketplaceEnabled: true,
        tenant: {
          status: "ACTIVE",
        },
      },
      select: { tenantId: true },
    });

    if (!seller?.tenantId) {
      throw failure(404, "FEEDBACK_PRODUCT_NOT_FOUND", "Product not found.");
    }

    const product = await db.product.findFirst({
      where: {
        tenantId: seller.tenantId,
        marketplaceSlug: productSlug,
      },
      select: {
        id: true,
        tenantId: true,
      },
    });

    if (!product || product.tenantId !== seller.tenantId) {
      throw failure(404, "FEEDBACK_PRODUCT_NOT_FOUND", "Product not found.");
    }

    return product;
  }

  async function list({
    storeSlug,
    productSlug,
    kind,
    query = {},
  }) {
    assertEnabled();
    const { page, limit } = parsePagination(query);
    const product = await resolveProduct(storeSlug, productSlug);

    if (!["reviews", "comments"].includes(kind)) {
      throw failure(400, "FEEDBACK_KIND_INVALID", "Invalid feedback type.");
    }

    const review = kind === "reviews";
    const model = review
      ? db.marketplaceProductReview
      : db.marketplaceProductComment;

    const where = {
      tenantId: product.tenantId,
      productId: product.id,
      status: "APPROVED",
    };

    const [total, items] = await Promise.all([
      model.count({ where }),
      model.findMany({
        where,
        orderBy: [
          { createdAt: "desc" },
          { id: "desc" },
        ],
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          body: true,
          createdAt: true,
          ...(review ? { rating: true } : {}),
          customer: {
            select: { name: true },
          },
        },
      }),
    ]);

    let rating = null;

    if (review) {
      const aggregate =
        await db.marketplaceProductReview.aggregate({
          where,
          _avg: { rating: true },
        });

      rating = {
        average: aggregate._avg.rating,
        count: total,
      };
    }

    const reviewMetadata = review && items.length ? await db.$queryRawUnsafe(`SELECT r.id,${require('./marketplace.reviewVerification')} AS verified,CASE WHEN a."reviewUpdatedAt"=r."updatedAt" THEN a.body END AS reply FROM "MarketplaceProductReview" r LEFT JOIN "MarketplaceReviewReply" a ON a."reviewId"=r.id WHERE r."tenantId"=$1 AND r."productId"=$2 AND r.status='APPROVED' AND r.id IN (SELECT value FROM jsonb_array_elements_text($3::jsonb))`,product.tenantId,product.id,JSON.stringify(items.map(i=>i.id))) : [];
    const meta = new Map(reviewMetadata.map(({id,...value})=>[id,value]));
    return {
      items: items.map(({ customer, ...item }) => ({
        ...item,
        author: customer?.name || "Customer",
        ...(meta.get(item.id)||{}),
      })),
      pagination: {
        page,
        limit,
        total,
        pages: Math.max(1, Math.ceil(total / limit)),
      },
      ...(review ? { rating } : {}),
    };
  }

  async function submit({
    storeSlug,
    productSlug,
    kind,
    payload,
    customer,
  }) {
    assertEnabled();

    // The caller must pass the middleware-verified customer,
    // never an identity from the request body.
    const customerId = requireCustomerIdentity(customer);

    if (!["reviews", "comments"].includes(kind)) {
      throw failure(400, "FEEDBACK_KIND_INVALID", "Invalid feedback type.");
    }

    const review = kind === "reviews";
    const data = review
      ? validateReview(payload)
      : validateComment(payload);

    const product = await resolveProduct(storeSlug, productSlug);

    const common = {
      tenantId: product.tenantId,
      productId: product.id,
      customerId,
      ...data,
      status: "PENDING",
    };

    let saved;

    if (review) {
      // Database unique constraint allows one review
      // per customer per product.
      saved = await db.marketplaceProductReview.upsert({
        where: {
          productId_customerId: {
            productId: product.id,
            customerId,
          },
        },
        create: common,
        update: {
          rating: data.rating,
          body: data.body,
          status: "PENDING",
        },
        select: {
          id: true,
          rating: true,
          body: true,
          status: true,
          updatedAt: true,
        },
      });
    } else {
      // Serialize comments for this customer/product pair.
      // The count and insert must run in the same transaction
      // to prevent concurrent requests bypassing the limit.
      saved = await db.$transaction(async (tx) => {
        const lockKey =
          `marketplace-comment:${customerId}:${product.id}`;

        await tx.$queryRaw`
          SELECT pg_advisory_xact_lock(
            hashtextextended(${lockKey}, 0)
          )::text AS locked
        `;

        const since = new Date(
          Date.now() - 60 * 60 * 1000
        );

        const recentCount =
          await tx.marketplaceProductComment.count({
            where: {
              tenantId: product.tenantId,
              productId: product.id,
              customerId,
              createdAt: { gte: since },
            },
          });

        if (recentCount >= 5) {
          throw failure(
            429,
            "FEEDBACK_RATE_LIMITED",
            "You have reached the comment limit. Try again later.",
          );
        }

        return tx.marketplaceProductComment.create({
          data: common,
          select: {
            id: true,
            body: true,
            status: true,
            createdAt: true,
          },
        });
      });
    }

    return saved;
  }

  return { list, submit };
}

module.exports = {
  createProductFeedbackService,
  feedbackEnabled,
};
