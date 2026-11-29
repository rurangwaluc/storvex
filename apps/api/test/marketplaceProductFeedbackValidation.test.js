"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  validateReview,
  validateComment,
  parsePagination,
  requireCustomerIdentity,
} = require("../src/modules/marketplace/marketplace.productFeedback.validation");

test("accepts genuine review data", () => {
  assert.deepEqual(
    validateReview({
      rating: 5,
      body: "  Very good product.  ",
    }),
    {
      rating: 5,
      body: "Very good product.",
    },
  );
});

test("rejects invalid star ratings", () => {
  for (const rating of [
    0, 6, -1, 2.5, "5", null, NaN, Infinity,
  ]) {
    assert.throws(
      () => validateReview({
        rating,
        body: "A genuine product review",
      }),
      { code: "FEEDBACK_RATING_INVALID" },
    );
  }
});

test("enforces review length", () => {
  for (const body of [
    "",
    "short",
    " ".repeat(30),
    "a".repeat(2001),
  ]) {
    assert.throws(
      () => validateReview({ rating: 4, body }),
    );
  }
});

test("accepts comments without ratings", () => {
  assert.deepEqual(
    validateComment({ body: " Is delivery available? " }),
    { body: "Is delivery available?" },
  );
});

test("rejects empty or oversized comments", () => {
  for (const body of [
    "", "   ", "x".repeat(2001), null,
  ]) {
    assert.throws(() => validateComment({ body }));
  }
});

test("rejects browser-controlled ownership and moderation", () => {
  const forbidden = [
    { customerId: "other" },
    { tenantId: "other" },
    { productId: "other" },
    { status: "APPROVED" },
  ];

  for (const fields of forbidden) {
    assert.throws(() =>
      validateReview({
        rating: 4,
        body: "This product works well.",
        ...fields,
      }),
    );

    assert.throws(() =>
      validateComment({
        body: "A comment",
        ...fields,
      }),
    );
  }
});

test("rejects unsafe control characters", () => {
  assert.throws(() =>
    validateComment({ body: "Hello\u0000world" }),
  );
});

test("enforces bounded pagination", () => {
  assert.deepEqual(
    parsePagination({ page: "2", limit: "10" }),
    { page: 2, limit: 10 },
  );

  for (const query of [
    { page: "-1" },
    { page: "0" },
    { page: "1.5" },
    { page: "100001" },
    { limit: "31" },
    { limit: "0" },
  ]) {
    assert.throws(() => parsePagination(query));
  }
});

test("rejects missing and inactive customer identities", () => {
  for (const identity of [
    null,
    {},
    { id: "customer-1", status: "DISABLED" },
    { id: "", status: "ACTIVE" },
  ]) {
    assert.throws(
      () => requireCustomerIdentity(identity),
      { code: "CUSTOMER_AUTH_REQUIRED" },
    );
  }

  assert.equal(
    requireCustomerIdentity({
      id: "customer-1",
      status: "ACTIVE",
    }),
    "customer-1",
  );
});
