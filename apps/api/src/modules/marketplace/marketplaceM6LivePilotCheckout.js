"use strict";
// M6: unmounted production-pilot checkout transport. Do not mount until
// authenticated HTTP, verified webhook, restricted DB posting and rollback pass.
const API = 'https://api.flutterwave.com/v3/payments';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REF = /^[A-Za-z0-9_-]{12,100}$/;
const AMOUNT = /^[1-9][0-9]{0,8}$/;
function reject(code) { const error = new Error(code); error.code=code; error.status=503; throw error; }
function pilotCheckoutContract({env={},trusted,customer,redirectUrl}={}) {
  if (env.NODE_ENV!=='production' || env.STORVEX_M6_LIVE_PILOT_ENABLED!=='true' ||
      env.FLUTTERWAVE_LIVE_ENABLED!=='true' ||
      env.STORVEX_MARKETPLACE_FLW_SANDBOX==='true' ||
      env.STORVEX_MARKETPLACE_TEST_SPLIT_ENABLED==='true' ||
      !UUID.test(env.STORVEX_M6_LIVE_PILOT_TENANT_ID||'') ||
      !/^FLWSECK-(?!TEST-)[A-Za-z0-9_-]{8,}$/.test(env.STORVEX_MARKETPLACE_FLW_LIVE_SECRET||'')) reject('M6_LIVE_PILOT_DISABLED');
  // trusted MUST originate from a fresh, protected server/database transaction.
  // This adapter cannot independently verify that provenance.
  if (!trusted || trusted.source!=='RESTRICTED_SERVER_DB_TRANSACTION' ||
      trusted.tenantId!==env.STORVEX_M6_LIVE_PILOT_TENANT_ID ||
      !UUID.test(trusted.tenantId||'') || !UUID.test(trusted.orderId||'') ||
      trusted.ownerAuthorized!==true || trusted.tenantActive!==true ||
      trusted.providerAccountApproved!==true || trusted.webhookReady!==true ||
      trusted.recoveryReady!==true || trusted.idempotencyReserved!==true ||
      trusted.checkoutReviewApproved!==true || trusted.policyApproved!==true ||
      trusted.commissionRateBps!==300 || trusted.commissionBaseKind!=='ITEM_SUBTOTAL' ||
      trusted.sellerBearsProviderFee!==true ||
      trusted.currency!=='RWF' || trusted.countryCode!=='RW' ||
      trusted.paymentVerified!==false || trusted.payoutAuthorized!==false ||
      trusted.autoSettlementAuthorized!==false || trusted.financialReleaseAuthorized!==false ||
      !REF.test(trusted.reference||'') || !AMOUNT.test(trusted.amount||'') ||
      trusted.splitInstruction != null || trusted.subaccounts != null) reject('M6_LIVE_CONTRACT_DENIED');
  // Fixed application URL; no arbitrary destination, localhost or credentials.
  if (redirectUrl!=='https://storvex.rw/marketplace/payment/return' ||
      !customer || typeof customer.email!=='string' ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email) || customer.email.length>254) reject('M6_LIVE_CONTRACT_DENIED');
  return Object.freeze({tx_ref:trusted.reference, amount:Number(trusted.amount),currency:'RWF',
    redirect_url:redirectUrl, customer:Object.freeze({email:customer.email}),
    payment_options:'mobilemoneyrwanda',customizations:Object.freeze({title:'Storvex Marketplace'})});
}
async function createLivePilotCheckout({env={},trusted,customer,redirectUrl,transport}={}) {
  const payload=pilotCheckoutContract({env,trusted,customer,redirectUrl});
  if (typeof transport!=='function') reject('M6_LIVE_TRANSPORT_UNAVAILABLE');
  const response=await transport(API,{
    method:'POST',redirect:'error',headers:Object.freeze({Authorization:`Bearer ${env.STORVEX_MARKETPLACE_FLW_LIVE_SECRET}`,
      'Content-Type':'application/json',Accept:'application/json'}),body:JSON.stringify(payload)
  });
  if (!response || response.ok!==true) reject('M6_LIVE_PROVIDER_REJECTED');
  let body;
  try { body=await response.json(); } catch { reject('M6_LIVE_PROVIDER_RESPONSE_INVALID'); }
  const link=body?.data?.link;
  let url;
  try { url=new URL(link); } catch { reject('M6_LIVE_PROVIDER_RESPONSE_INVALID'); }
  if (body.status!=='success' || typeof link!=='string' || link.length>2048 ||
      url.protocol!=='https:' || url.hostname!=='checkout.flutterwave.com' ||
      !/^\/v3\/hosted\/pay\/[A-Za-z0-9_-]+$/.test(url.pathname) ||
      url.username || url.password || url.search || url.hash || url.href!==link)
    reject('M6_LIVE_PROVIDER_RESPONSE_INVALID');
  // Checkout creation does not prove payment or authorize financial posting.
  return Object.freeze({checkoutUrl:link,reference:trusted.reference,
    paymentVerified:false,postingAuthorized:false,payoutAuthorized:false,settlementReconciled:false});
}
module.exports=Object.freeze({pilotCheckoutContract,createLivePilotCheckout});
