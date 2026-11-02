"use strict";

// BE-06: isolated Flutterwave v3 Standard API sandbox adapter.
// Not imported by the production router or existing subscription billing.
const API = "https://api.flutterwave.com/v3/payments";
const VERIFY = "https://api.flutterwave.com/v3/transactions/";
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
function checkoutLink(value) {
  try {
    const u = new URL(value);
    return u.protocol === "https:" && u.hostname === "checkout-v2.dev-flutterwave.com" &&
      !u.username && !u.password && !u.hash;
  } catch { return false; }
}
function contract({intent, context, customer, redirectUrl, env}) {
  if (!context || context.serverAuthorized !== true || context.reviewOnly !== true ||
      context.financialOperationsEnabled !== false || !context.tenantId ||
      !intent || intent.tenantId !== context.tenantId ||
      intent.provider !== "FLUTTERWAVE" || intent.status !== "PENDING" ||
      !reference(intent.reference) ||
      !Number.isSafeInteger(intent.amount) || intent.amount <= 0 ||
      intent.collectionMode !== "PLATFORM_COLLECTED" ||
      intent.subaccounts != null || intent.split != null ||
      !customer || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email || "") ||
      !safeHttps(redirectUrl, "storvex.rw", "/marketplace/payment/return")) {
    // A configured redirect URL is required; deliberately not exposed while unapproved.
    deny("MARKETPLACE_FLW_CONTRACT_DENIED");
  }
  const market = approvedMarket(intent,context,env);
  return Object.freeze({reference:intent.reference, amount:intent.amount, currency:market.currency, paymentOptions:market.paymentOptions, email:customer.email});
}
// No provider calls, writes or settlement authority unless an explicit internal transport is injected.
async function createSandboxCheckout({intent, context, customer, redirectUrl, env = {}, transport} = {}) {
  sandbox(env);
  if (typeof transport !== "function") deny();
  const trusted = contract({intent,context,customer,redirectUrl,env});
  const response = await transport(API, {
    method:"POST", redirect:"error", headers:{Authorization:`Bearer ${env.STORVEX_MARKETPLACE_FLW_TEST_SECRET}`,"Content-Type":"application/json",Accept:"application/json"},
    body:JSON.stringify({tx_ref:trusted.reference,amount:trusted.amount,currency:trusted.currency,redirect_url:redirectUrl,customer:{email:trusted.email},payment_options:trusted.paymentOptions,customizations:{title:"Storvex Marketplace"}})
  });
  if (!response || response.ok !== true) deny("MARKETPLACE_FLW_PROVIDER_REJECTED");
  const data = await response.json();
  if (data?.status !== "success" || !checkoutLink(data?.data?.link)) deny("MARKETPLACE_FLW_BAD_RESPONSE");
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
module.exports=Object.freeze({createSandboxCheckout,inspectSandboxTransaction,MARKETS});
