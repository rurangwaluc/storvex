"use strict";

const MAX_BODY = 2000;
const MAX_PAGE = 100000;
const MAX_LIMIT = 30;

function reject(code) {
  const error = new Error(code);
  error.code = code;
  error.status = 400;
  throw error;
}

function normalizedBody(value, minimum) {
  if (typeof value !== "string") {
    reject("FEEDBACK_BODY_REQUIRED");
  }

  const body = value.trim();
  const length = Array.from(body).length;

  if (
    length < minimum ||
    length > MAX_BODY ||
    /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(body)
  ) {
    reject("FEEDBACK_BODY_INVALID");
  }

  return body;
}

function validateReview(payload) {
  if (
    !payload ||
    typeof payload !== "object" ||
    Array.isArray(payload)
  ) {
    reject("FEEDBACK_PAYLOAD_INVALID");
  }

  if (
    typeof payload.rating !== "number" ||
    !Number.isInteger(payload.rating) ||
    payload.rating < 1 ||
    payload.rating > 5
  ) {
    reject("FEEDBACK_RATING_INVALID");
  }

  if (
    Object.keys(payload).some(
      (key) => !["rating", "body"].includes(key)
    )
  ) {
    reject("FEEDBACK_FIELDS_INVALID");
  }

  return Object.freeze({
    rating: payload.rating,
    body: normalizedBody(payload.body, 10),
  });
}

function validateComment(payload) {
  if (
    !payload ||
    typeof payload !== "object" ||
    Array.isArray(payload)
  ) {
    reject("FEEDBACK_PAYLOAD_INVALID");
  }

  if (
    Object.keys(payload).some((key) => key !== "body")
  ) {
    reject("FEEDBACK_FIELDS_INVALID");
  }

  return Object.freeze({
    body: normalizedBody(payload.body, 1),
  });
}

function parsePagination(query = {}) {
  if (
    !query ||
    typeof query !== "object" ||
    Array.isArray(query)
  ) {
    reject("FEEDBACK_PAGINATION_INVALID");
  }

  function integer(value, fallback, maximum) {
    if (value === undefined) return fallback;

    if (
      typeof value !== "string" &&
      typeof value !== "number"
    ) {
      reject("FEEDBACK_PAGINATION_INVALID");
    }

    const input = String(value);

    if (!/^[1-9]\d*$/.test(input)) {
      reject("FEEDBACK_PAGINATION_INVALID");
    }

    const parsed = Number(input);

    if (!Number.isSafeInteger(parsed) || parsed > maximum) {
      reject("FEEDBACK_PAGINATION_INVALID");
    }

    return parsed;
  }

  return Object.freeze({
    page: integer(query.page, 1, MAX_PAGE),
    limit: integer(query.limit, 10, MAX_LIMIT),
  });
}

function requireCustomerIdentity(identity) {
  if (
    !identity ||
    typeof identity !== "object" ||
    typeof identity.id !== "string" ||
    !identity.id.trim() ||
    identity.status !== "ACTIVE"
  ) {
    const error = new Error("CUSTOMER_AUTH_REQUIRED");
    error.code = "CUSTOMER_AUTH_REQUIRED";
    error.status = 401;
    throw error;
  }

  return identity.id;
}

module.exports = {
  validateReview,
  validateComment,
  parsePagination,
  requireCustomerIdentity,
};
