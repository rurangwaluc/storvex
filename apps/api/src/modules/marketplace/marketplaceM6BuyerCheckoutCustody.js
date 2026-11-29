'use strict';
/** M6 internal checkout custody bridge. UNMOUNTED. ISOLATED REVIEW ONLY.
 * This module never initiates Flutterwave checkout and never authorizes posting.
 * The existing SQL writer performs the decisive session/order/stock/policy checks.
 */
const {createHmac} = require('node:crypto');
const ID=/^[A-Za-z0-9_-]{1,160}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REF=/^svx_live_[A-Za-z0-9_-]{12,90}$/;
const WRITER='storvex_marketplace_m6_live_checkout_writer';
function denied(code='M6_CUSTODY_BRIDGE_DENIED') { throw Object.assign(new Error(code),{code,status:503}); }
function checkReviewEnv(env){
 if(!['test','development'].includes(env.NODE_ENV) ||
    env.STORVEX_M6_CUSTODY_BRIDGE_REVIEW_ENABLED!=='true' ||
    env.FLUTTERWAVE_LIVE_ENABLED==='true' || env.STORVEX_M6_LIVE_PILOT_ENABLED==='true' ||
    typeof env.STORVEX_M6_REFERENCE_HMAC_KEY!=='string' ||
    env.STORVEX_M6_REFERENCE_HMAC_KEY.length<32) denied('M6_CUSTODY_BRIDGE_DISABLED');
}
function deriveIds(key,{buyerId,orderId,idempotencyKey}){
 const digest=createHmac('sha256',key).update('STORVEX_M6_ISOLATED_CUSTODY_V1\0')
  .update(JSON.stringify([buyerId,orderId,idempotencyKey])).digest('hex');
 return Object.freeze({intentId:'svx_int_'+digest.slice(0,40),attemptId:'svx_att_'+digest.slice(0,40),
  reference:'svx_live_'+digest.slice(0,40)});
}
function checkReceipt(value,expected){
 if(!value || typeof value!=='object' || Array.isArray(value) ||
    value.source!=='RESTRICTED_POSTGRES_LIVE_CHECKOUT_WRITER' ||
    value.buyerId!==expected.buyerId || value.orderId!==expected.orderId ||
    value.intentId!==expected.intentId || value.attemptId!==expected.attemptId ||
    value.reference!==expected.reference || !ID.test(value.tenantId||'') ||
    value.currency!=='RWF' || value.commissionRateBps!==300 ||
    value.stockReserved!==true || value.idempotencyReserved!==true ||
    value.committed!==false || value.checkoutAuthorized!==false ||
    value.providerCheckoutAuthorized!==false || value.postingAuthorized!==false ||
    value.payoutAuthorized!==false || value.financialReleaseAuthorized!==false ||
    typeof value.amount!=='string' || !/^[1-9][0-9]*$/.test(value.amount) ||
    BigInt(value.amount)>BigInt(Number.MAX_SAFE_INTEGER)) denied('M6_CUSTODY_WRITER_RECEIPT_DENIED');
}
function checkReader(value,writer){
 if(!value || value.source!=='RESTRICTED_POSTGRES_COMMITTED_CUSTODY' ||
    value.tenantId!==writer.tenantId || value.orderId!==writer.orderId ||
    value.intentId!==writer.intentId || value.attemptId!==writer.attemptId ||
    value.reference!==writer.reference || value.amount!==writer.amount ||
    value.currency!=='RWF' || value.countryCode!=='RW' ||
    value.commissionRateBps!==300 || value.commissionBaseKind!=='ITEM_SUBTOTAL' ||
    value.policyApproved!==true || value.stockReserved!==true ||
    value.idempotencyReserved!==true || value.sellerBearsProviderFee!==true ||
    value.payoutAuthorized!==false || value.financialReleaseAuthorized!==false)
   denied('M6_CUSTODY_POST_COMMIT_DENIED');
}
/**
 * writerDb must be a separate least-privileged backend DB connection capable of
 * SET LOCAL ROLE to the NOLOGIN writer. loadCommitted must use an independent
 * restricted reader connection; never reuse the writer transaction.
 * buyerId and sessionHandle must originate exclusively from validated server-side
 * buyer authentication (never from client-supplied JSON). No HTTP route is mounted.
 */
async function reserveM6IsolatedCustody({env=process.env,writerDb,loadCommitted,buyerId,sessionHandle,orderId,idempotencyKey}={}){
 checkReviewEnv(env);
 if(!writerDb||typeof writerDb.$transaction!=='function'||typeof loadCommitted!=='function'||
    !ID.test(buyerId||'') || !ID.test(orderId||'') || !ID.test(sessionHandle||'') ||
    sessionHandle.length<12 || !ID.test(idempotencyKey||'') || idempotencyKey.length<12)
   denied();
 const ids=deriveIds(env.STORVEX_M6_REFERENCE_HMAC_KEY,{buyerId,orderId,idempotencyKey});
 if(!REF.test(ids.reference))denied();
 const receipt=await writerDb.$transaction(async tx=>{
  await tx.$executeRaw`SET LOCAL ROLE storvex_marketplace_m6_live_checkout_writer`;
  const auth=await tx.$queryRaw`SELECT current_user AS role,rolsuper AS superuser,
    rolbypassrls AS bypassrls,rolcanlogin AS canlogin,
    has_function_privilege(current_user,
      'public."marketplaceM6ReserveLiveCheckout"(text,text,text,text,text,text,text)','EXECUTE') AS can_execute,
    has_table_privilege(current_user,'public."MarketplacePaymentIntent"','INSERT,UPDATE,DELETE') AS direct_payment_write,
    has_table_privilege(current_user,'public."MarketplaceLedgerEntry"','INSERT,UPDATE,DELETE') AS direct_ledger_write
    FROM pg_catalog.pg_roles WHERE rolname=current_user`;
  const role=auth?.length===1?auth[0]:null;
  if(!role || role.role!==WRITER || role.superuser!==false || role.bypassrls!==false ||
     role.canlogin!==false || role.can_execute!==true ||
     role.direct_payment_write!==false || role.direct_ledger_write!==false)
    denied('M6_CUSTODY_WRITER_ROLE_DENIED');
  const rows=await tx.$queryRaw`SELECT public."marketplaceM6ReserveLiveCheckout"(
   ${ids.intentId},${ids.attemptId},${ids.reference},${buyerId},${sessionHandle},${orderId},${idempotencyKey}) AS receipt`;
  const value=rows?.length===1?rows[0].receipt:null;
  checkReceipt(value,{...ids,buyerId,orderId});
  return value;
 },{maxWait:3000,timeout:10000});
 // The transaction has resolved. This independent reader must see a committed row.
 const committed=await loadCommitted(ids.reference);
 checkReader(committed,receipt);
 return Object.freeze({status:'CUSTODY_COMMITTED_REVIEW_ONLY',reference:ids.reference,
   tenantId:receipt.tenantId,orderId,amount:receipt.amount,currency:'RWF',
   paymentVerified:false,checkoutAuthorized:false,providerCheckoutAuthorized:false,
   postingAuthorized:false,payoutAuthorized:false,financialReleaseAuthorized:false});
}
module.exports=Object.freeze({reserveM6IsolatedCustody,deriveIds});
