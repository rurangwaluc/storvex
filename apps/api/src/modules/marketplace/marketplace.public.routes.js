const express = require("express");

const controller = require("./marketplace.public.controller");
const {
  listPublicMarketplaceMarkets,
} = require("../../config/markets");

const customerAuth = require("./marketplace.customer.auth");
const customerOtp = require("./marketplace.customer.otp");
const customerPasswordReset = require("./marketplace.customer.passwordReset");
const authenticateMarketplaceCustomer = require("./marketplace.customer.authenticate");
const optionallyAuthenticateMarketplaceCustomer = require("./marketplace.customer.optional");

const productFeedback = require("./marketplace.productFeedback.controller");
const {postBuyerDispute} = require("./marketplace.buyerDisputes");

const router = express.Router();

router.get("/markets", (req, res) => {
  return res.json({
    markets: listPublicMarketplaceMarkets(),
  });
});

router.post(
  "/customer/register",
  customerAuth.registerCustomer,
);

router.post(
  "/customer/login",
  customerAuth.loginCustomer,
);

router.post("/customer/otp/request", express.json({limit:"8kb"}), customerOtp.requestCode);
router.post("/customer/otp/verify", express.json({limit:"8kb"}), customerOtp.verify);

router.post(
  "/customer/forgot-password",
  customerPasswordReset.forgotPassword,
);

router.post(
  "/customer/reset-password",
  customerPasswordReset.resetPassword,
);

router.post(
  "/customer/logout",
  authenticateMarketplaceCustomer,
  customerAuth.logoutCustomer,
);

router.get(
  "/customer/me",
  authenticateMarketplaceCustomer,
  customerAuth.getCurrentCustomer,
);

router.patch(
  "/customer/me",
  authenticateMarketplaceCustomer,
  customerAuth.updateCustomerDetails,
);

router.post(
  "/customer/change-password",
  authenticateMarketplaceCustomer,
  customerAuth.changeCustomerPassword,
);

router.get(
  "/customer/orders",
  authenticateMarketplaceCustomer,
  customerAuth.listCustomerOrders,
);
// WEB-04 buyer-owned dispute request; disabled until isolated DB approval.
router.post(
  "/customer/orders/:orderId/disputes",
  express.json({limit:"2kb"}),
  authenticateMarketplaceCustomer,
  postBuyerDispute,
);

router.get(
  "/customer/orders/:orderId/document",
  authenticateMarketplaceCustomer,
  require("./marketplace.buyerDocuments").getBuyerOrderDocument,
);

router.post(
  "/analytics/events",
  express.json(),
  optionallyAuthenticateMarketplaceCustomer,
  controller.recordAnalyticsEvent,
);

router.post(
  "/requests/review",
  express.json({ limit: "12kb" }),
  optionallyAuthenticateMarketplaceCustomer,
  controller.previewRequest,
);
router.post(
  "/requests",
  optionallyAuthenticateMarketplaceCustomer,
  controller.createRequest,
);
router.get(
  "/requests/:trackingToken",
  controller.trackRequest,
);
router.get(
  "/catalogue",
  controller.getCatalogue,
);
router.get("/stores", controller.listStores);
router.get("/stores/:storeSlug", controller.getStore);
router.get(
  "/stores/:storeSlug/products/:productSlug",
  controller.getProduct,
);

// STORVEX / PRODUCT REVIEWS + COMMENTS
// Disabled by default until database acceptance is complete.
router.get(
  "/stores/:storeSlug/products/:productSlug/reviews",
  productFeedback.listReviews,
);

router.get(
  "/stores/:storeSlug/products/:productSlug/comments",
  productFeedback.listComments,
);

router.post(
  "/stores/:storeSlug/products/:productSlug/reviews",
  express.json({ limit: "8kb" }),
  authenticateMarketplaceCustomer,
  productFeedback.submitReview,
);

router.post(
  "/stores/:storeSlug/products/:productSlug/comments",
  express.json({ limit: "8kb" }),
  authenticateMarketplaceCustomer,
  productFeedback.submitComment,
);

router.get("/products", controller.listProducts);

// WEB-04 local-only operator progress path. Separate account-session auth,
// active tenant membership and fresh transaction-scoped OWNER verification.
// Remains unavailable until explicitly authorized SQL installation.
router.use("/operator", require("./marketplaceWeb04OperatorRouter").createRouter());

module.exports = router;
