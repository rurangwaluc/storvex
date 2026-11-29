'use strict';
// Restricted, review-only PostgreSQL custody caller. NEVER pass the normal app
// Prisma client: the connection must authenticate as an audited restricted login.
const { randomUUID, createHmac } = require('node:crypto');
const ID = /^[A-Za-z0-9_-]{1,160}$/;
const KEY = /^[A-Za-z0-9_-]{12,160}$/;
function stop() { throw Object.assign(new Error('BUYER_ATTEMPT_CUSTODY_UNAVAILABLE'), {code:'BUYER_ATTEMPT_CUSTODY_UNAVAILABLE'}); }
function splitPolicy(v, sandboxReview=false) {
  if (v.commissionPolicyId == null && v.commissionRateBps == null &&
      v.commissionBaseAmount == null && v.commissionBaseKind == null) return null;
  if (typeof v.commissionPolicyId !== 'string' || !ID.test(v.commissionPolicyId) ||
      v.commissionRateBps !== 300 ||
      v.commissionBaseKind !== 'ITEM_SUBTOTAL' ||
      v.policyStatus !== 'APPROVED' || v.policyApproved !== true ||
      (!sandboxReview && v.sellerBearsProviderFee !== true) ||
      (sandboxReview && v.sellerBearsProviderFee !== false) ||
      typeof v.commissionBaseAmount !== 'string' ||
      !/^(0|[1-9][0-9]{0,15})$/.test(v.commissionBaseAmount) ||
      BigInt(v.commissionBaseAmount) > BigInt(v.amount)) stop();
  return Object.freeze({commissionPolicyId:v.commissionPolicyId,
    commissionRateBps:300,commissionBaseAmount:v.commissionBaseAmount,
    commissionBaseKind:'ITEM_SUBTOTAL',policyStatus:'APPROVED',
    policyApproved:true,
    sellerBearsProviderFee:v.sellerBearsProviderFee});
}
function validate(v, expected, requireSplitPolicy=false,
  sandboxReview=false) {
  if (!v || typeof v!=='object' || v.buyerId!==expected.buyerId ||
      v.orderId!==expected.orderId || !ID.test(v.tenantId||'') ||
      v.reference!==expected.reference || v.provider!=='FLUTTERWAVE' ||
      v.currency!=='RWF' || v.countryCode!=='RW' ||
      v.status!=='PENDING' || v.intentStatus!=='PROCESSING' ||
      v.checkoutAuthorized!==true || v.authority!=='RESTRICTED_POSTGRES_BUYER_CHECKOUT' ||
      v.durable!==true || v.buyerAuthorized!==true ||
      v.sessionRevalidatedUnderLock!==true || v.policySnapshotApproved!==true ||
      v.stockReserved!==true || v.financialOperationsEnabled!==false ||
      v.collectionMode!=='PLATFORM_COLLECTED' || v.split!==null || v.subaccounts!==null ||
      !v.customer || typeof v.customer.email!=='string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.customer.email) ||
      v.paymentVerified!==false ||
      v.ledgerPosted!==false || v.postingAuthorized!==false ||
      v.releaseAuthorized!==false ||
      v.payoutAuthorized!==false || !/^[1-9][0-9]{0,15}$/.test(v.amount||'')) stop();
  const policy=splitPolicy(v,sandboxReview);
  if (requireSplitPolicy && !policy) stop();
  return Object.freeze({...(policy||{}),intentId:v.intentId,attemptId:v.attemptId,reference:v.reference,provider:'FLUTTERWAVE',
    buyerId:v.buyerId,orderId:v.orderId,tenantId:v.tenantId,amount:v.amount,
    currency:v.currency,countryCode:v.countryCode,status:'PENDING',intentStatus:'PROCESSING',
    checkoutAuthorized:true,authority:v.authority,durable:true,
    buyerAuthorized:true,sessionRevalidatedUnderLock:true,policySnapshotApproved:true,
    stockReserved:true,financialOperationsEnabled:false,
    collectionMode:'PLATFORM_COLLECTED',split:null,subaccounts:null,customer:Object.freeze({email:v.customer.email}),
    paymentVerified:false,ledgerPosted:false,postingAuthorized:false,releaseAuthorized:false,payoutAuthorized:false});
}
async function reserveBuyerAttemptReview({buyerId,sessionId,orderId,idempotencyKey,
  restrictedDb,hmacSecret,runRestricted,
  requireSplitPolicy=false,sandboxReview=false}={}) {
  if (![buyerId,sessionId,orderId].every(x=>typeof x==='string' && ID.test(x)) ||
      typeof idempotencyKey!=='string' || !KEY.test(idempotencyKey) ||
      typeof hmacSecret!=='string' || hmacSecret.length<32 ||
      !restrictedDb || restrictedDb.roleVerified!==true ||
      restrictedDb.canPostFinancials!==false || restrictedDb.canTransfer!==false ||
      typeof runRestricted!=='function') stop();
  // Deterministic credentials for a retry. Not buyer-controlled; no browser
  // supplied provider reference. Unique buyer+order+idempotency namespace.
  const digest=createHmac('sha256',hmacSecret).update(JSON.stringify([
    'STORVEX_BUYER_TEST_V1',buyerId,orderId,idempotencyKey])).digest('hex');
  const expected={buyerId,orderId,reference:`svx_test_${digest.slice(0,56)}`};
  const intentId=`svx_int_${digest.slice(0,56)}`;
  const attemptId=`svx_att_${digest.slice(0,56)}`;
  let rows;
  try {
    rows=await runRestricted(restrictedDb,{
      sql:'SELECT public."marketplaceBuyerReserveTestAttemptReview"($1,$2,$3,$4,$5,$6,$7) AS custody',
      params:[intentId,attemptId,expected.reference,buyerId,sessionId,orderId,idempotencyKey]});
  } catch (_) { stop(); }
  if (!Array.isArray(rows) || rows.length!==1) stop();
  const result=validate(
    rows[0].custody,expected,
    requireSplitPolicy,sandboxReview
  );
  if(result.intentId!==intentId || result.attemptId!==attemptId) stop();
  return result;
}
module.exports=Object.freeze({reserveBuyerAttemptReview});
