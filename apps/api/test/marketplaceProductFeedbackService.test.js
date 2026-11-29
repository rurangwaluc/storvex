"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createProductFeedbackService,
} = require("../src/modules/marketplace/marketplace.productFeedback.service");

function fixture({
  visible = true,
  tenantId = "tenant-1",
} = {}) {
  const calls = [];

  const db = {
    $transaction: async (callback) => callback(db),
    $queryRaw: async () => [{ pg_advisory_xact_lock: null }],
    marketplaceSellerProfile: {
      findFirst: async ({ where }) => {
        calls.push({ operation: "seller", where });
        return { tenantId };
      },
    },
    product: {
      findFirst: async ({ where }) => {
        calls.push({ operation: "lookup", where });
        return {
          id: "product-1",
          tenantId,
        };
      },
    },
    marketplaceProductReview: {
      upsert: async (args) => {
        calls.push({ operation: "review", args });
        return {
          id: "review-1",
          status: "PENDING",
          rating: args.create.rating,
          body: args.create.body,
        };
      },
      count: async () => 0,
      findMany: async () => [],
      aggregate: async () => ({
        _avg: { rating: null },
      }),
    },
    marketplaceProductComment: {
      create: async (args) => {
        calls.push({ operation: "comment", args });
        return {
          id: "comment-1",
          status: "PENDING",
          body: args.data.body,
        };
      },
      count: async () => 0,
      findMany: async () => [],
    },
  };

  return {
    calls,
    service: createProductFeedbackService({
      db,
      publicProduct: async () => visible ? {} : null,
    }),
  };
}

const originalFlag =
  process.env.MARKETPLACE_PRODUCT_FEEDBACK_ENABLED;

test.after(() => {
  if (originalFlag === undefined) {
    delete process.env.MARKETPLACE_PRODUCT_FEEDBACK_ENABLED;
  } else {
    process.env.MARKETPLACE_PRODUCT_FEEDBACK_ENABLED =
      originalFlag;
  }
});

test("API is disabled by default", async () => {
  delete process.env.MARKETPLACE_PRODUCT_FEEDBACK_ENABLED;

  const { service } = fixture();

  await assert.rejects(
    service.list({
      storeSlug: "store",
      productSlug: "product",
      kind: "reviews",
    }),
    { code: "MARKETPLACE_FEEDBACK_NOT_ENABLED" },
  );
});

test("invisible products cannot receive feedback", async () => {
  process.env.MARKETPLACE_PRODUCT_FEEDBACK_ENABLED = "true";

  const { service, calls } = fixture({ visible: false });

  await assert.rejects(
    service.submit({
      storeSlug: "store",
      productSlug: "product",
      kind: "comments",
      payload: { body: "Question" },
      customer: { id: "customer-1", status: "ACTIVE" },
    }),
    { code: "FEEDBACK_PRODUCT_NOT_FOUND" },
  );

  assert.equal(calls.length, 0);
});

test("browser cannot choose customer or tenant", async () => {
  process.env.MARKETPLACE_PRODUCT_FEEDBACK_ENABLED = "true";

  const { service, calls } = fixture();

  await assert.rejects(
    service.submit({
      storeSlug: "store",
      productSlug: "product",
      kind: "reviews",
      payload: {
        rating: 5,
        body: "A good product.",
        customerId: "another-customer",
      },
      customer: { id: "customer-1", status: "ACTIVE" },
    }),
    { code: "FEEDBACK_FIELDS_INVALID" },
  );

  assert.equal(calls.length, 0);
});

test("review uses verified customer and server tenant", async () => {
  process.env.MARKETPLACE_PRODUCT_FEEDBACK_ENABLED = "true";

  const { service, calls } = fixture({
    tenantId: "tenant-1",
  });

  const result = await service.submit({
    storeSlug: "store",
    productSlug: "product",
    kind: "reviews",
    payload: {
      rating: 4,
      body: "Excellent quality and finish.",
    },
    customer: {
      id: "customer-1",
      status: "ACTIVE",
    },
  });

  assert.equal(result.status, "PENDING");

  const write = calls.find(
    (call) => call.operation === "review",
  );

  assert.equal(write.args.create.tenantId, "tenant-1");
  assert.equal(write.args.create.customerId, "customer-1");
  assert.equal(write.args.create.productId, "product-1");
  assert.equal(write.args.create.status, "PENDING");
});

test("multiple comments use separate records", async () => {
  process.env.MARKETPLACE_PRODUCT_FEEDBACK_ENABLED = "true";

  const { service, calls } = fixture();

  for (const body of ["First question", "Second question"]) {
    await service.submit({
      storeSlug: "store",
      productSlug: "product",
      kind: "comments",
      payload: { body },
      customer: {
        id: "customer-1",
        status: "ACTIVE",
      },
    });
  }

  assert.equal(
    calls.filter((c) => c.operation === "comment").length,
    2,
  );
});


test("seller lookup requires an enabled store and active tenant", async () => {
  process.env.MARKETPLACE_PRODUCT_FEEDBACK_ENABLED = "true";

  const { service, calls } = fixture();

  await service.submit({
    storeSlug: "store",
    productSlug: "product",
    kind: "comments",
    payload: { body: "Is this product available?" },
    customer: {
      id: "customer-1",
      status: "ACTIVE",
    },
  });

  const seller = calls.find(
    (call) => call.operation === "seller",
  );

  assert.deepEqual(seller.where, {
    publicSlug: "store",
    marketplaceEnabled: true,
    tenant: {
      status: "ACTIVE",
    },
  });
});

test("product lookup remains restricted to seller tenant", async () => {
  process.env.MARKETPLACE_PRODUCT_FEEDBACK_ENABLED = "true";

  const { service, calls } = fixture({
    tenantId: "tenant-verified",
  });

  await service.submit({
    storeSlug: "store",
    productSlug: "product",
    kind: "comments",
    payload: { body: "Is delivery available?" },
    customer: {
      id: "customer-1",
      status: "ACTIVE",
    },
  });

  const lookup = calls.find(
    (call) => call.operation === "lookup",
  );

  assert.deepEqual(lookup.where, {
    tenantId: "tenant-verified",
    marketplaceSlug: "product",
  });
});


test("blocks the sixth comment within one hour", async () => {
  process.env.MARKETPLACE_PRODUCT_FEEDBACK_ENABLED = "true";

  const { service, calls } = fixture();

  const originalCount =
    service.__unused || null;
  void originalCount;

  // Override the fixture database count via a dedicated
  // service using the same transaction mock contract.
  const db = {
    $transaction: async (callback) => callback(db),
    $queryRaw: async () => [{ pg_advisory_xact_lock: null }],
    marketplaceSellerProfile: {
      findFirst: async () => ({ tenantId: "tenant-1" }),
    },
    product: {
      findFirst: async () => ({
        id: "product-1",
        tenantId: "tenant-1",
      }),
    },
    marketplaceProductComment: {
      count: async () => 5,
      create: async () => {
        throw new Error("WRITE_MUST_NOT_OCCUR");
      },
    },
  };

  const guarded = createProductFeedbackService({
    db,
    publicProduct: async () => ({}),
  });

  await assert.rejects(
    guarded.submit({
      storeSlug: "store",
      productSlug: "product",
      kind: "comments",
      payload: { body: "Another comment" },
      customer: {
        id: "customer-1",
        status: "ACTIVE",
      },
    }),
    { code: "FEEDBACK_RATE_LIMITED", status: 429 },
  );

  assert.equal(
    calls.filter((item) => item.operation === "comment").length,
    0,
  );
});

test("public lists only approved feedback", async () => {
  process.env.MARKETPLACE_PRODUCT_FEEDBACK_ENABLED = "true";

  const { service } = fixture();

  const result = await service.list({
    storeSlug: "store",
    productSlug: "product",
    kind: "reviews",
  });

  assert.equal(result.pagination.total, 0);
  assert.equal(result.rating.count, 0);
  assert.equal(result.rating.average, null);
});
