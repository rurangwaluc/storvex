'use strict';
// Unmounted development-only contract. Does not issue a provider checkout,
// access PostgreSQL, authorize financial release, or accept caller-supplied amounts.
const MONEY = /^(0|[1-9][0-9]{0,18})$/;
const ID = /^[a-zA-Z0-9_-]{1,160}$/;
const MAX = 9223372036854775807n;
const MARKET = Object.freeze({RW:'RWF',UG:'UGX',KE:'KES',TZ:'TZS',GH:'GHS',NG:'NGN'});
function blocked(code) { const err=new Error(code); err.code=code; throw err; }
function integer(v) {
  if (typeof v !== 'string' || !MONEY.test(v)) blocked('BUYER_PAYMENT_AMOUNT_INVALID');
  const n=BigInt(v);
  if (n===0n || n>MAX) blocked('BUYER_PAYMENT_AMOUNT_INVALID');
  return n;
}
function assertBuyerPaymentInitiation({buyer,order,review,policy,session,controls}={}) {
  // Inputs MUST come from fresh trusted backend/database reads in the same protected transaction.
  // This function does not establish their provenance or permit routing by itself.
  if (!controls || controls.source!=='TRUSTED_SERVER_TRANSACTION' ||
      controls.releaseAuthorized!==false || controls.financialOperationsEnabled!==false ||
      controls.providerCheckoutAuthorized!==false) blocked('BUYER_PAYMENT_RELEASE_DENIED');
  if (!buyer || !session || session.active!==true || session.revoked!==false ||
      !ID.test(buyer.id||'') || !ID.test(session.buyerId||'') ||
      buyer.id!==session.buyerId || buyer.active!==true) blocked('BUYER_PAYMENT_BUYER_DENIED');
  if (!order || !ID.test(order.id||'') || !ID.test(order.tenantId||'') ||
      !ID.test(order.buyerId||'') || order.buyerId!==buyer.id ||
      !['CONFIRMED','PENDING_PAYMENT'].includes(order.status) ||
      order.paymentVerified!==false || order.refunded!==false ||
      order.cancelled!==false) blocked('BUYER_PAYMENT_ORDER_DENIED');
  if (!review || review.orderId!==order.id || review.tenantId!==order.tenantId ||
      review.buyerId!==buyer.id || review.serverConfirmed!==true ||
      review.stockReserved!==true || review.expired!==false ||
      !Object.hasOwn(MARKET,review.countryCode) ||
      MARKET[review.countryCode]!==review.currency ||
      review.currency!==order.currency || review.amount!==order.totalAmount) blocked('BUYER_PAYMENT_REVIEW_DENIED');
  integer(review.amount);
  if (!policy || policy.approved!==true || policy.tenantId!==order.tenantId ||
      policy.countryCode!==review.countryCode || policy.currency!==review.currency ||
      ![300,500].includes(policy.rateBps) || policy.sellerBearsProviderFee!==true ||
      policy.approvedSnapshotMatches!==true) blocked('BUYER_PAYMENT_POLICY_DENIED');
  return Object.freeze({
    eligibleForFurtherReview:true,
    buyerId:buyer.id,tenantId:order.tenantId,orderId:order.id,
    amount:review.amount,currency:review.currency,countryCode:review.countryCode,
    checkoutAuthorized:false,postingAuthorized:false,releaseAuthorized:false
  });
}
module.exports=Object.freeze({assertBuyerPaymentInitiation});
