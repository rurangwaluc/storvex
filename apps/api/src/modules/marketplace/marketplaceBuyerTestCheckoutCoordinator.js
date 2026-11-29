"use strict";
// Buyer-specific, UNMOUNTED Flutterwave TEST checkout initiation.
// This function is only useful with an independently reviewed, restricted
// PostgreSQL adapter. It never posts money or authorizes payout.
const { createSandboxCheckout } = require('./marketplaceFlutterwaveSandboxAdapter');
const REF = /^[A-Za-z0-9_-]{12,100}$/;
const ID = /^[A-Za-z0-9_-]{1,160}$/;
const MONEY = /^[1-9][0-9]{0,18}$/;
const MARKETS = Object.freeze({RW:'RWF',UG:'UGX',KE:'KES',TZ:'TZS',GH:'GHS',NG:'NGN'});
function deny(reason='BUYER_TEST_CHECKOUT_DENIED') { const e=new Error(reason);e.code=reason;throw e; }
function verifyPending(v,buyerId,orderId) {
 if(!v || typeof v!=='object' || v.authority!=='RESTRICTED_POSTGRES_BUYER_CHECKOUT' ||
    v.durable!==true || v.buyerAuthorized!==true || v.sessionRevalidatedUnderLock!==true ||
    v.policySnapshotApproved===false || v.policySnapshotApproved!==true ||
    v.stockReserved!==true || v.financialOperationsEnabled!==false ||
    v.postingAuthorized!==false || v.releaseAuthorized!==false ||
    v.buyerId!==buyerId || v.orderId!==orderId || !ID.test(v.tenantId||'') ||
    !REF.test(v.reference||'') || v.provider!=='FLUTTERWAVE' ||
    v.status!=='PENDING' || !Object.hasOwn(MARKETS,v.countryCode) ||
    MARKETS[v.countryCode]!==v.currency || typeof v.amount!=='string' ||
    !MONEY.test(v.amount) || BigInt(v.amount)>BigInt(Number.MAX_SAFE_INTEGER) ||
    !Number.isSafeInteger(Number(v.amount)) || v.collectionMode!=='PLATFORM_COLLECTED' ||
    v.split!==null || v.subaccounts!==null ||
    !v.customer || typeof v.customer.email!=='string') deny();
 return Object.freeze({buyerId,orderId,tenantId:v.tenantId,reference:v.reference,
   countryCode:v.countryCode,currency:v.currency,amount:Number(v.amount),email:v.customer.email});
}
/**
 * The only data accepted from the HTTP boundary are the authenticated buyer ID,
 * its server-managed session handle, and the selected order ID. The adapter MUST
 * validate buyer/order/tenant + active session under DB locks, and atomically
 * create or reuse a pending intent. It must commit before it resolves.
 * Never hold a PostgreSQL transaction open across a provider network call.
 * Duplicate provider calls may occur on network retry: durable idempotency and
 * provider-reference reconciliation are mandatory before mounting any route.
 */
async function initiateBuyerTestCheckout({buyerId,orderId,sessionHandle,
  reserveRestrictedPendingIntent,env={},transport,redirectUrl}={}) {
 if(!ID.test(buyerId||'')||!ID.test(orderId||'')||typeof sessionHandle!=='string'||
    sessionHandle.length<12 || typeof reserveRestrictedPendingIntent!=='function' ||
    typeof transport!=='function') deny();
 // Fail before DB access if this is anything other than the explicit TEST mode.
 if(env.NODE_ENV!=='development' || env.STORVEX_MARKETPLACE_FLW_SANDBOX!=='true' ||
    env.FLUTTERWAVE_LIVE_ENABLED==='true' ||
    typeof env.STORVEX_MARKETPLACE_FLW_TEST_SECRET!=='string' ||
    !/^FLWSECK_TEST-[A-Za-z0-9_-]+$/.test(env.STORVEX_MARKETPLACE_FLW_TEST_SECRET)) deny('BUYER_TEST_CHECKOUT_DISABLED');
 const pending=await reserveRestrictedPendingIntent({buyerId,orderId,sessionHandle});
 const review=verifyPending(pending,buyerId,orderId);
 const result=await createSandboxCheckout({
   intent:{tenantId:review.tenantId,provider:'FLUTTERWAVE',status:'PENDING',
     reference:review.reference,amount:review.amount,currency:review.currency,
     country:review.countryCode,collectionMode:'PLATFORM_COLLECTED',split:null,subaccounts:null},
   context:{serverAuthorized:true,reviewOnly:true,financialOperationsEnabled:false,
     tenantId:review.tenantId,country:review.countryCode},
   customer:{email:review.email}, redirectUrl,env,transport
 });
 if(result.reference!==review.reference||result.verified!==false||!result.checkoutUrl)deny();
 return Object.freeze({status:'PENDING',tenantId:review.tenantId,orderId:review.orderId,
  reference:review.reference,currency:review.currency,amount:review.amount.toString(),
  checkoutUrl:result.checkoutUrl,paymentVerified:false,ledgerPosted:false,
  commissionPosted:false,financialOperationsEnabled:false,payoutAuthorized:false});
}
module.exports=Object.freeze({initiateBuyerTestCheckout});
