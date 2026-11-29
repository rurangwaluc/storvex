"use strict";

const {
  createProductFeedbackService,
} = require("./marketplace.productFeedback.service");

const service = createProductFeedbackService();

function respondError(res, error) {
  const status = Number(error?.status);

  if (
    Number.isInteger(status) &&
    status >= 400 &&
    status < 500
  ) {
    return res.status(status).json({
      code: error.code || "FEEDBACK_INVALID",
      message: error.message,
    });
  }

  if (status === 503) {
    return res.status(503).json({
      code: "MARKETPLACE_FEEDBACK_NOT_ENABLED",
      message: "Product feedback is not available yet.",
    });
  }

  console.error("Marketplace feedback request failed:", error);

  return res.status(500).json({
    code: "FEEDBACK_UNAVAILABLE",
    message: "Product feedback could not be processed.",
  });
}

function list(kind) {
  return async (req, res) => {
    res.set("Cache-Control", "no-store");

    try {
      const result = await service.list({
        storeSlug: req.params.storeSlug,
        productSlug: req.params.productSlug,
        kind,
        query: req.query,
      });

      return res.json(result);
    } catch (error) {
      return respondError(res, error);
    }
  };
}

function submit(kind) {
  return async (req, res) => {
    res.set("Cache-Control", "private, no-store");

    try {
      const result = await service.submit({
        storeSlug: req.params.storeSlug,
        productSlug: req.params.productSlug,
        kind,
        payload: req.body,
        customer: req.marketplaceCustomer,
      });

      return res.status(201).json({
        feedback: result,
        message: "Submitted for review.",
      });
    } catch (error) {
      return respondError(res, error);
    }
  };
}

module.exports = {
  listReviews: list("reviews"),
  listComments: list("comments"),
  submitReview: submit("reviews"),
  submitComment: submit("comments"),
};
