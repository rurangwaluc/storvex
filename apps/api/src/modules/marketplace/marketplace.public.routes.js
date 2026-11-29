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
router.post(
 "/customer/payments/test-return",
 express.json({limit:"1kb"}),
 authenticateMarketplaceCustomer,
 require("./marketplaceM6PaymentReturn").createHandler()
);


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

const contactChange = require("./marketplace.customer.contactChange");
const buyerSettings = require("./marketplace.customer.settings");
router.get("/customer/settings",authenticateMarketplaceCustomer,buyerSettings.getSettings);
router.patch("/customer/settings",express.json({limit:"2kb"}),authenticateMarketplaceCustomer,buyerSettings.updateSettings);
router.get("/customer/sessions",authenticateMarketplaceCustomer,buyerSettings.listSessions);
router.delete("/customer/sessions/:id",authenticateMarketplaceCustomer,buyerSettings.revokeSession);
router.post("/customer/privacy-requests",express.json({limit:"2kb"}),authenticateMarketplaceCustomer,buyerSettings.requestPrivacy);
const buyerPhoto = require("./marketplace.customer.photo");
router.post("/customer/contact-change/request", authenticateMarketplaceCustomer, contactChange.request);
router.post("/customer/contact-change/verify", authenticateMarketplaceCustomer, contactChange.verify);
router.get("/customer/profile-photo", authenticateMarketplaceCustomer, buyerPhoto.get);
router.put("/customer/profile-photo", authenticateMarketplaceCustomer, buyerPhoto.put);
router.delete("/customer/profile-photo", authenticateMarketplaceCustomer, buyerPhoto.remove);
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

// M6 / custody-only review endpoint: disabled in production and LIVE mode.
// Reuses the existing verified customer JWT + database session middleware.
// No Flutterwave initiation or payout; requires separately injected restricted DB clients.
const m6BuyerCustodyRoute = require('./marketplaceM6BuyerCustodyRoute');
router.post(
  '/customer/orders/:orderId/payments/live-custody-review',
  m6BuyerCustodyRoute.requireReviewEnabled,
  express.json({limit:'1kb'}),
  authenticateMarketplaceCustomer,
  m6BuyerCustodyRoute.handle,
);

// Buyer TEST checkout route: authenticated, fail-closed until independent
// restricted PostgreSQL adapter and provider authorization are accepted.
router.post(
  "/customer/orders/:orderId/payments/test-checkout",
  express.json({limit:"1kb"}),
  authenticateMarketplaceCustomer,
  require("./marketplaceBuyerCheckoutRuntime").buildBuyerCheckoutHandler(),
);

// M6 browser acceptance is available only from the dedicated loopback host.
router.get("/customer/purchase/test-capability", authenticateMarketplaceCustomer, async(req,res)=>{
  try {
    const purchase=req.app.locals.storvexM6BrowserPurchase===true;
    if(!purchase&&req.app.locals.storvexM6BrowserRollback!==true) return res.status(404).json({code:"M6_BROWSER_TEST_DISABLED"});
    const boundary=require("./marketplaceM6PurchaseBoundary");boundary.assertEnabled(process.env);
    const db=await require("../../config/database").$queryRaw`SELECT current_database() AS name`;
    if(db[0]?.name!==boundary.DB) return res.status(403).json({code:"M6_PURCHASE_DATABASE_DENIED"});
    if(purchase){
      const enabled=[
        "STORVEX_M6_BUYER_PREPARE_COMMIT_TEST_ENABLED",
        "STORVEX_M6_SANDBOX_PLAN_ENABLED",
        "STORVEX_MARKETPLACE_TEST_SPLIT_ENABLED",
        "STORVEX_MARKETPLACE_FLW_SANDBOX",
        "STORVEX_BUYER_TEST_CHECKOUT_HTTP_ENABLED"
      ].every(k=>process.env[k]==="true");

      const safe=[
        "FLUTTERWAVE_LIVE_ENABLED",
        "STORVEX_MARKETPLACE_FLW_LIVE_ENABLED",
        "STORVEX_M6_LIVE_PILOT_ENABLED"
      ].every(k=>process.env[k]==="false");

      if(!enabled||!safe||process.env.NODE_ENV!=="development")
        return res.status(403).json({code:"M6_PURCHASE_DISABLED"});

      return res.set("Cache-Control","no-store").json({
        mode:"PURCHASE_TEST",
        providerCheckoutAuthorized:false
      });
    }

    res.set("Cache-Control","no-store").json({
      mode:"ROLLBACK_ONLY",
      providerCheckoutAuthorized:false
    });
  }catch(error){res.status(error.status||500).json({code:error.status?error.code:"M6_BROWSER_TEST_UNAVAILABLE"});}
});
router.post("/customer/purchase/test-rollback",express.json({limit:"12kb"}),authenticateMarketplaceCustomer,async(req,res)=>{
  try{
    if(req.app.locals.storvexM6BrowserRollback!==true) return res.status(404).json({code:"M6_BROWSER_TEST_DISABLED"});
    const result=await require("./marketplace.request.service").prepareOnlinePickup(req.body||{}, {customer:req.marketplaceCustomer,session:req.marketplaceCustomerSession},false,true);
    res.set("Cache-Control","no-store").json(result);
  }catch(error){const conflict=["P2034","P2002"].includes(error.code)||(error.code==="P2010"&&error.meta?.code==="40001");res.status(conflict?409:(error.status||500)).json({code:conflict?"M6_PURCHASE_RETRY":(error.status?error.code:"M6_ROLLBACK_FAILED")});}
});
// M6 isolated TEST-only order preparation; never invokes a provider.
for (const [path, reviewOnly] of [["/customer/purchase/test-review",true],["/customer/purchase/test-prepare",false]]) {
  router.post(path, express.json({limit:"12kb"}), authenticateMarketplaceCustomer, async (req,res)=>{
    try {
      if(!reviewOnly&&(req.app.locals.storvexM6BrowserRollback===true||process.env.STORVEX_M6_BUYER_PREPARE_COMMIT_TEST_ENABLED!=="true"))return res.status(403).json({code:"M6_PURCHASE_COMMIT_DISABLED"});
      const result=await require("./marketplace.request.service").prepareOnlinePickup(req.body||{}, {customer:req.marketplaceCustomer,session:req.marketplaceCustomerSession},reviewOnly);
      res.set("Cache-Control","no-store");
      return res.json(result);
    } catch(error){
      const conflict=["P2034","P2002"].includes(error.code)||(error.code==="P2010"&&error.meta?.code==="40001");
      return res.status(conflict?409:(error.status||500)).json({code:conflict?"M6_PURCHASE_RETRY":(error.status?error.code:"M6_PURCHASE_FAILED")});
    }
  });
}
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
