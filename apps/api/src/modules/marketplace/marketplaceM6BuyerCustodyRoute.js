'use strict';
// Review-only integration with the EXISTING authenticated marketplace customer route.
// Dedicated database connections MUST be provided by trusted in-process host wiring.
const {createM6BuyerCustodyHttp}=require('./marketplaceM6BuyerCustodyHttp');
const ID=/^[A-Za-z0-9_-]{1,160}$/;
const allowed=env=>(env.NODE_ENV==='development'||env.NODE_ENV==='test')&&
 env.STORVEX_M6_CUSTODY_BRIDGE_REVIEW_ENABLED==='true'&&
 env.STORVEX_M6_BUYER_HTTP_REVIEW_ENABLED==='true'&&
 env.FLUTTERWAVE_LIVE_ENABLED!=='true'&&env.STORVEX_M6_LIVE_PILOT_ENABLED!=='true';
function requireReviewEnabled(req,res,next){
 if(!allowed(process.env))return res.status(503).json({code:'M6_HTTP_DISABLED'});
 return next();
}
function verifiedBuyerFromExistingMiddleware(req){
 const customer=req.marketplaceCustomer;
 const session=req.marketplaceCustomerSession;
 if(!customer||!session||customer.status!=='ACTIVE'||
    session.customerId!==customer.id||session.isRevoked!==false||
    !Number.isFinite(new Date(session.expiresAt).getTime())||
    new Date(session.expiresAt).getTime()<=Date.now()||
    !ID.test(customer.id||'')||!ID.test(session.id||''))return null;
 return {verified:true,subject:'MARKETPLACE_BUYER',buyerId:customer.id,sessionHandle:session.id};
}
async function handle(req,res){
 try{
  if(!allowed(process.env))return res.status(503).json({code:'M6_HTTP_DISABLED'});
  // Exact order must match route and body. No tenant or money may come from the browser.
  if(!ID.test(req.params?.orderId||'')||!req.body||
      Object.keys(req.body).length!==1||req.body.orderId!==req.params.orderId)
   return res.status(400).json({code:'BODY_DENIED'});
  const config=req.app?.locals?.storvexM6CustodyReview;
  if(!config||!config.writerDb||typeof config.loadCommitted!=='function'||
     typeof config.origin!=='string')return res.status(503).json({code:'M6_HTTP_UNCONFIGURED'});
  // Actual existing JWT and DB session verification has already run as Express middleware.
  const authenticated=verifiedBuyerFromExistingMiddleware(req);
  if(!authenticated)return res.status(401).json({code:'BUYER_SESSION_DENIED'});
  const handler=createM6BuyerCustodyHttp({
    env:process.env,origin:config.origin,writerDb:config.writerDb,
    loadCommitted:config.loadCommitted,authenticateBuyer:async()=>authenticated
  });
  return await handler(req,res);
 }catch(_){return res.status(503).json({code:'M6_HTTP_CUSTODY_UNAVAILABLE'});}
}
module.exports=Object.freeze({requireReviewEnabled,handle,verifiedBuyerFromExistingMiddleware});
