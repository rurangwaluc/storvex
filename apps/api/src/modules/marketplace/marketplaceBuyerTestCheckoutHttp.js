"use strict";
// HTTP boundary only. An independently privileged, reviewed PostgreSQL adapter
// must be injected. Never accepts browser amounts, policy, splits or tenant.
const { initiateBuyerTestCheckout } = require('./marketplaceBuyerTestCheckoutCoordinator');
const ID = /^[A-Za-z0-9_-]{1,160}$/;
const ERROR = 'MARKETPLACE_BUYER_TEST_CHECKOUT_UNAVAILABLE';
function createBuyerTestCheckoutHttp({reserveRestrictedPendingIntent, transport, env=process.env, redirectUrl='https://storvex.rw/marketplace/payment/return', initiate=initiateBuyerTestCheckout}={}) {
  return async function buyerTestCheckoutHttp(req,res) {
    const buyerId = req.marketplaceCustomer?.id;
    const session = req.marketplaceCustomerSession;
    const orderId = req.params?.orderId;
    if (!ID.test(buyerId||'') || !ID.test(orderId||'') || !ID.test(session?.id||'') || session.customerId!==buyerId || session.isRevoked!==false || new Date(session.expiresAt).getTime()<=Date.now()) {
      return res.status(401).json({code:'MARKETPLACE_BUYER_SESSION_INVALID'});
    }
    // Absolutely no client-supplied payment parameters. Route accepts empty JSON only.
    const payload=req.body;
    if (payload!==undefined && (payload===null || typeof payload!=='object' || Array.isArray(payload) || Object.keys(payload).length!==0)) {
      return res.status(400).json({code:'MARKETPLACE_BUYER_PAYMENT_BODY_REJECTED'});
    }
    // Even if operators accidentally enable one flag, remain closed.
    if (env.NODE_ENV!=='development' || env.STORVEX_MARKETPLACE_FLW_SANDBOX!=='true' || env.FLUTTERWAVE_LIVE_ENABLED==='true' || env.STORVEX_BUYER_TEST_CHECKOUT_HTTP_ENABLED!=='true' || typeof reserveRestrictedPendingIntent!=='function' || typeof transport!=='function') {
      return res.status(503).json({code:ERROR});
    }
    try {
      const localReturn=
 req.app?.locals?.storvexM6BrowserPurchase===true &&
 env.NODE_ENV==="development" &&
 env.STORVEX_M6_SANDBOX_PLAN_ENABLED==="true" &&
 env.STORVEX_MARKETPLACE_FLW_SANDBOX==="true" &&
 env.STORVEX_M6_LOCAL_RETURN_ENABLED==="true" &&
 env.FLUTTERWAVE_LIVE_ENABLED==="false" &&
 env.STORVEX_MARKETPLACE_FLW_LIVE_ENABLED==="false" &&
 env.STORVEX_M6_LIVE_PILOT_ENABLED==="false";

 const result=await initiate({
 buyerId,orderId,sessionHandle:session.id,
 reserveRestrictedPendingIntent,transport,env,
 redirectUrl:localReturn
  ?"http://localhost:3001/marketplace/payment/return"
  :redirectUrl
 });
      if (!result || result.status!=='PENDING' || result.paymentVerified!==false || result.ledgerPosted!==false || result.commissionPosted!==false || result.financialOperationsEnabled!==false || result.payoutAuthorized!==false || typeof result.checkoutUrl!=='string') throw Error('UNVERIFIED');
      return res.status(200).json({status:'PENDING',checkoutUrl:result.checkoutUrl,reference:result.reference,currency:result.currency,amount:result.amount,paymentVerified:false});
    } catch (error) {

      if (
        req.app?.locals?.storvexM6BrowserPurchase===true &&
        env.NODE_ENV==='development' &&
        env.STORVEX_MARKETPLACE_FLW_SANDBOX==='true' &&
        env.FLUTTERWAVE_LIVE_ENABLED==='false' &&
        env.STORVEX_MARKETPLACE_FLW_LIVE_ENABLED==='false' &&
        env.STORVEX_M6_LIVE_PILOT_ENABLED==='false'
      ) {
        const safeCode=value=>{
          const v=String(value||'UNKNOWN');
          return /^[A-Z0-9_]{1,100}$/.test(v)
            ?v:'REDACTED';
        };

        const frames=String(error?.stack||'')
          .split(String.fromCharCode(10))
          .slice(1)
          .map(line=>line.match(
            /([A-Za-z0-9_.-]+[.]js:[0-9]+:[0-9]+)/
          )?.[1])
          .filter(Boolean)
          .slice(0,8);

        console.error('[M6 PAYMENT FAILURE]',{
          code:safeCode(error?.code),
          causeCode:safeCode(error?.cause?.code),
          frames
        });
      }

      if (error?.code === 'MARKETPLACE_TEST_SELLER_SETTLEMENT_PENDING' &&
          env.NODE_ENV === 'development' &&
          env.STORVEX_MARKETPLACE_FLW_SANDBOX === 'true') {
        return res.status(409).json({code:'MARKETPLACE_TEST_SELLER_SETTLEMENT_PENDING'});
      }
      return res.status(503).json({code:ERROR});
    }
  };
}
module.exports=Object.freeze({createBuyerTestCheckoutHttp});
