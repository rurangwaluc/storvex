'use strict';
/** M6 HTTP boundary, deliberately unmounted. No provider call or financial authorization. */
const {reserveM6IsolatedCustody}=require('./marketplaceM6BuyerCheckoutCustody');
const ID=/^[A-Za-z0-9_-]{1,160}$/;
const KEY=/^[A-Za-z0-9_-]{12,160}$/;
const SESSION=/^[A-Za-z0-9_-]{12,160}$/;
const safe=(v,re)=>typeof v==='string'&&re.test(v);
function reply(res,status,body){res.status(status).json(body);}
function createM6BuyerCustodyHttp({env=process.env,authenticateBuyer,writerDb,loadCommitted,origin}={}){
  if(typeof authenticateBuyer!=='function'||!writerDb||typeof loadCommitted!=='function'||typeof origin!=='string'||!/^https?:\/\/[^/]+$/.test(origin))throw new Error('M6_HTTP_UNCONFIGURED');
  return async function m6BuyerCustodyHttp(req,res){
    try{
      // Fail closed independently of the bridge. No mount in LIVE or production.
      if(env.NODE_ENV!=='test'&&env.NODE_ENV!=='development'||env.STORVEX_M6_CUSTODY_BRIDGE_REVIEW_ENABLED!=='true'||env.FLUTTERWAVE_LIVE_ENABLED==='true'||env.STORVEX_M6_LIVE_PILOT_ENABLED==='true')return reply(res,503,{code:'M6_HTTP_DISABLED'});
      if(req.method!=='POST')return reply(res,405,{code:'METHOD_NOT_ALLOWED'});
      if(req.get('origin')!==origin)return reply(res,403,{code:'ORIGIN_DENIED'});
      if(req.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')return reply(res,415,{code:'CONTENT_TYPE_DENIED'});
      if(!req.body||typeof req.body!=='object'||Array.isArray(req.body)||Object.keys(req.body).length!==1||!safe(req.body.orderId,ID))return reply(res,400,{code:'BODY_DENIED'});
      const idempotencyKey=req.get('idempotency-key');
      if(!safe(idempotencyKey,KEY))return reply(res,400,{code:'IDEMPOTENCY_KEY_DENIED'});
      // The callback MUST perform real server-side session verification before returning.
      // No session cookie/header/body value is accepted as proof by this handler.
      const principal=await authenticateBuyer(req);
      if(!principal||principal.verified!==true||principal.subject!=='MARKETPLACE_BUYER'||!safe(principal.buyerId,ID)||!safe(principal.sessionHandle,SESSION))return reply(res,401,{code:'BUYER_SESSION_DENIED'});
      const result=await reserveM6IsolatedCustody({env,writerDb,loadCommitted,buyerId:principal.buyerId,sessionHandle:principal.sessionHandle,orderId:req.body.orderId,idempotencyKey});
      return reply(res,202,{status:result.status,reference:result.reference,orderId:result.orderId,currency:result.currency,amount:result.amount,paymentVerified:false,checkoutAuthorized:false,providerCheckoutAuthorized:false,postingAuthorized:false,payoutAuthorized:false,financialReleaseAuthorized:false});
    }catch(err){
      // Denials and database errors do not expose tenant existence or financial state.
      return reply(res,503,{code:'M6_HTTP_CUSTODY_UNAVAILABLE'});
    }
  };
}
module.exports=Object.freeze({createM6BuyerCustodyHttp});
