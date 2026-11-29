"use strict";

// BE-06: isolated Flutterwave v3 Standard API sandbox adapter.
// Not imported by the production router or existing subscription billing.
const API = "https://api.flutterwave.com/v3/payments";
const VERIFY = "https://api.flutterwave.com/v3/transactions/";
const CHECKOUT_HOSTS = new Set([
  "checkout.flutterwave.com",
  "checkout-v2.dev-flutterwave.com",
]);
// Explicit, reviewed collection-method pairs. Test availability is not merchant approval.
const MARKETS = Object.freeze({
  RW: Object.freeze({currency:"RWF", paymentOptions:"mobilemoneyrwanda"}),
  UG: Object.freeze({currency:"UGX", paymentOptions:"mobilemoneyuganda"}),
  KE: Object.freeze({currency:"KES", paymentOptions:"mpesa"}),
  TZ: Object.freeze({currency:"TZS", paymentOptions:"mobilemoneytanzania"}),
  GH: Object.freeze({currency:"GHS", paymentOptions:"mobilemoneyghana"}),
  NG: Object.freeze({currency:"NGN", paymentOptions:"card"}),
});
function approvedMarket(intent, context, env) {
  // Legacy Rwanda snapshots can omit the country; all other markets must bind it.
  const country = intent.country === undefined && intent.currency === "RWF" ? "RW" : intent.country;
  const countryContext = context.country === undefined && country === "RW" ? "RW" : context.country;
  if (typeof country !== "string" || country !== countryContext ||
      !Object.hasOwn(MARKETS,country) || MARKETS[country].currency !== intent.currency) {
    deny("MARKETPLACE_FLW_MARKET_DENIED");
  }
  // Sandbox market allowlist is operator-controlled; never supplied by checkout clients.
  const allowed = (env.STORVEX_MARKETPLACE_FLW_SANDBOX_MARKETS || "RW").split(",");
  if (allowed.some(x => !Object.hasOwn(MARKETS,x)) || !allowed.includes(country) || new Set(allowed).size!==allowed.length) {
    deny("MARKETPLACE_FLW_MARKET_NOT_ENABLED");
  }
  return MARKETS[country];
}

function deny(code = "MARKETPLACE_FLW_SANDBOX_UNAVAILABLE") {
  const err = new Error(code); err.code = code; err.status = 503; throw err;
}
function sandbox(env) {
  if (!env || env.NODE_ENV !== "development" ||
      env.STORVEX_MARKETPLACE_FLW_SANDBOX !== "true" ||
      env.FLUTTERWAVE_LIVE_ENABLED === "true" ||
      !/^FLWSECK_TEST-[A-Za-z0-9_-]+$/.test(env.STORVEX_MARKETPLACE_FLW_TEST_SECRET || "")) deny();
}
function reference(value) { return typeof value === "string" && /^[A-Za-z0-9_-]{12,100}$/.test(value); }
function safeHttps(url, host, path) {
  try {
    const v = new URL(url);
    return v.protocol === "https:" && v.hostname === host && v.pathname === path &&
      !v.username && !v.password && !v.hash && !v.search;
  } catch { return false; }
}
const CHECKOUT_URL_PATTERN = /^https:\/\/(?:checkout\.flutterwave\.com\/v3\/hosted\/pay\/[A-Za-z0-9_-]+|checkout-v2\.dev-flutterwave\.com\/v3\/hosted\/pay\/[A-Za-z0-9_-]+|checkout-v2\.dev-flutterwave\.com\/pay\/[A-Za-z0-9_/?=&%.-]+)$/;

function checkoutLink(value) {
  if (typeof value !== "string" || value.length > 2048 ||
      !CHECKOUT_URL_PATTERN.test(value)) return false;
  try {
    return new URL(value).href === value;
  } catch {
    return false;
  }
}
function contract({intent, context, customer, redirectUrl, env, splitInstruction}) {
  if (!context || context.serverAuthorized !== true || context.reviewOnly !== true ||
      context.financialOperationsEnabled !== false || !context.tenantId ||
      !intent || intent.tenantId !== context.tenantId ||
      intent.provider !== "FLUTTERWAVE" || intent.status !== "PENDING" ||
      !reference(intent.reference) ||
      !Number.isSafeInteger(intent.amount) || intent.amount <= 0 ||
      intent.collectionMode !== "PLATFORM_COLLECTED" ||
      intent.subaccounts != null || intent.split != null ||
      !customer || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email || "") ||
      !(
 safeHttps(redirectUrl,"storvex.rw","/marketplace/payment/return") ||
 (
  env.NODE_ENV==="development" &&
  env.STORVEX_M6_SANDBOX_PLAN_ENABLED==="true" &&
  env.STORVEX_MARKETPLACE_FLW_SANDBOX==="true" &&
  env.STORVEX_M6_LOCAL_RETURN_ENABLED==="true" &&
  env.FLUTTERWAVE_LIVE_ENABLED==="false" &&
  env.STORVEX_MARKETPLACE_FLW_LIVE_ENABLED==="false" &&
  env.STORVEX_M6_LIVE_PILOT_ENABLED==="false" &&
  redirectUrl==="http://localhost:3001/marketplace/payment/return"
 )
)) {
    // A configured redirect URL is required; deliberately not exposed while unapproved.
    deny("MARKETPLACE_FLW_CONTRACT_DENIED");
  }
  const market = approvedMarket(intent,context,env);
  const splitMode = env.STORVEX_MARKETPLACE_TEST_SPLIT_ENABLED === 'true';
  if (splitMode) {
    if (!splitInstruction || splitInstruction.reference !== intent.reference ||
        splitInstruction.amount !== String(intent.amount) ||
        splitInstruction.currency !== intent.currency ||
        splitInstruction.commissionRateBps !== 300 ||
        splitInstruction.paymentVerified !== false ||
        splitInstruction.postingAuthorized !== false ||
        splitInstruction.payoutAuthorized !== false ||
        !Array.isArray(splitInstruction.subaccounts) || splitInstruction.subaccounts.length !== 1) deny('MARKETPLACE_FLW_SPLIT_UNVERIFIED');
    const item = splitInstruction.subaccounts[0];
    if (!item || !/^RS_[A-Za-z0-9]{8,100}$/.test(item.id || '') ||
        item.transaction_charge_type !== 'flat' ||
        !/^[0-9]{1,18}$/.test(String(item.transaction_charge)) ||
        String(item.transaction_charge) !== splitInstruction.platformCommission) deny('MARKETPLACE_FLW_SPLIT_UNVERIFIED');
  } else if (splitInstruction != null) deny('MARKETPLACE_FLW_SPLIT_DISABLED');
  return Object.freeze({reference:intent.reference, amount:intent.amount, currency:market.currency, paymentOptions:market.paymentOptions, email:customer.email,
    subaccounts:splitMode ? Object.freeze(splitInstruction.subaccounts.map(item => Object.freeze({...item}))) : null});
}
// No provider calls, writes or settlement authority unless an explicit internal transport is injected.
async function createSandboxCheckout({intent, context, customer, redirectUrl, env = {}, transport, splitInstruction} = {}) {
  sandbox(env);
  if (typeof transport !== "function") deny();
  const trusted = contract({intent,context,customer,redirectUrl,env,splitInstruction});
  const response = await transport(API, {
    method:"POST", redirect:"error", headers:{Authorization:`Bearer ${env.STORVEX_MARKETPLACE_FLW_TEST_SECRET}`,"Content-Type":"application/json",Accept:"application/json"},
    body:JSON.stringify({tx_ref:trusted.reference,amount:trusted.amount,currency:trusted.currency,redirect_url:redirectUrl,customer:{email:trusted.email},payment_options:trusted.paymentOptions,customizations:{title:"Storvex Marketplace"},...(trusted.subaccounts ? {subaccounts:trusted.subaccounts} : {})})
  });
  if (!response || response.ok !== true) {
    if (env.NODE_ENV === "development") {
      let detail = "";
      try {
        const body = await response?.json();
        detail = [
          body?.message,
          body?.error,
          body?.data?.message
        ].filter(v => typeof v === "string").join(" ");
      } catch {}

      const category =
        /currency|RWF/i.test(detail) ? "CURRENCY" :
        /payment.?option|payment.?method|mobile.?money/i.test(detail) ? "PAYMENT_METHOD" :
        /merchant|account|business|activation/i.test(detail) ? "MERCHANT_ACCOUNT" :
        /auth|permission|credential|api.?key/i.test(detail) ? "AUTHORIZATION" :
        /amount|limit/i.test(detail) ? "AMOUNT_OR_LIMIT" :
        /redirect|callback|url/i.test(detail) ? "REDIRECT_URL" :
        "UNCLASSIFIED";

      console.error("[STORVEX TEST Flutterwave rejection]", {
        httpStatus: Number.isInteger(response?.status)
          ? response.status : null,
        category
      });
    }
    deny("MARKETPLACE_FLW_PROVIDER_REJECTED");
  }
  const data = await response.json();
  if (data?.status !== "success" || !checkoutLink(data?.data?.link)) {
    if (env.NODE_ENV === "development") {
      const link = data?.data?.link;
      let hostApproved = false;
      let pathApproved = false;
      let sqlPatternApproved = false;
      if (typeof link === "string") {
        try {
          const u = new URL(link);
          hostApproved = u.protocol === "https:" &&
            CHECKOUT_HOSTS.has(u.hostname) &&
            !u.username && !u.password && !u.hash;
          pathApproved =
            (u.hostname === "checkout.flutterwave.com" &&
             u.pathname.startsWith("/v3/hosted/pay/")) ||
            (u.hostname === "checkout-v2.dev-flutterwave.com" &&
             u.pathname.startsWith("/pay/"));
          sqlPatternApproved = checkoutLink(link);
        } catch {}
      }
      console.error("[STORVEX TEST provider response contract]", {
        statusSuccess: data?.status === "success",
        linkPresent: typeof link === "string" && link.length > 0,
        hostApproved,
        pathApproved,
        sqlPatternApproved
      });
    }
    deny("MARKETPLACE_FLW_BAD_RESPONSE");
  }
  return Object.freeze({provider:"FLUTTERWAVE",reference:trusted.reference,status:"PENDING",checkoutUrl:data.data.link,verified:false});
}
async function inspectSandboxTransaction({id, env={}, transport}={}) {
  sandbox(env);
  if (typeof transport !== "function" || !Number.isSafeInteger(id) || id<=0) deny();
  const response=await transport(`${VERIFY}${id}/verify`,{method:"GET",redirect:"error",headers:{Authorization:`Bearer ${env.STORVEX_MARKETPLACE_FLW_TEST_SECRET}`,Accept:"application/json"}});
  if (!response || response.ok!==true) deny("MARKETPLACE_FLW_VERIFY_UNAVAILABLE");
  const body=await response.json();
  // BE-07 will independently bind tx_ref/amount/currency/order before any posting.
  return Object.freeze({provider:"FLUTTERWAVE",reportedStatus: typeof body?.data?.status === "string"?body.data.status:"UNKNOWN",finalized:false,credited:false});
}

async function verifySandboxBuyerReturn({
 id,expected,env={},transport
}={}){

 sandbox(env);

 if(
  env.STORVEX_M6_PAYMENT_RETURN_ENABLED!=="true" ||
  env.FLUTTERWAVE_LIVE_ENABLED!=="false" ||
  env.STORVEX_MARKETPLACE_FLW_LIVE_ENABLED!=="false" ||
  env.STORVEX_M6_LIVE_PILOT_ENABLED!=="false" ||
  !Number.isSafeInteger(id) || id<=0 ||
  typeof transport!=="function" ||
  !expected ||
  !/^svx_test_[a-f0-9]{56}$/.test(expected.reference||"") ||
  !/^[1-9][0-9]{0,15}$/.test(expected.amount||"") ||
  expected.currency!=="RWF"
 )deny("M6_RETURN_CONTRACT_DENIED");

 const response=await transport(`${VERIFY}${id}/verify`,{
  method:"GET",
  redirect:"error",
  headers:{
   Authorization:`Bearer ${env.STORVEX_MARKETPLACE_FLW_TEST_SECRET}`,
   Accept:"application/json"
  }
 });

 if(response?.ok!==true)
  deny("M6_RETURN_PROVIDER_UNAVAILABLE");

 const body=await response.json();
 const d=body?.data;

 if(
  body?.status!=="success" ||
  String(d?.id)!==String(id) ||
  d?.tx_ref!==expected.reference ||
  String(d?.amount)!==expected.amount ||
  d?.currency!==expected.currency
 )deny("M6_RETURN_PAYMENT_MISMATCH");

 const state=new Map([
  ["successful","VERIFIED"],
  ["pending","PENDING"],
  ["failed","FAILED"],
  ["cancelled","CANCELLED"]
 ]).get(d.status)||"UNCONFIRMED";

 return Object.freeze({
  state,
  providerVerified:state==="VERIFIED",
  amount:expected.amount,
  currency:expected.currency,
  paymentMethod:d.payment_type==="card"?"Card":"Flutterwave",
  paymentRecorded:false,
  financialPostingPerformed:false,
  payoutAuthorized:false
 });
}

module.exports=Object.freeze({
 createSandboxCheckout,
 inspectSandboxTransaction,
 verifySandboxBuyerReturn,
 MARKETS
});

