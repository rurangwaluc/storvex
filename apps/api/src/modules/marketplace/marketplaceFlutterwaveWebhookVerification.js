"use strict";
// BE-07: isolated verification/quarantine boundary. Deliberately not an Express route.
// Never mutates money, payment intent, order, seller balance, or ledger.
const crypto = require("node:crypto");
const {MARKETS} = require("./marketplaceFlutterwaveSandboxAdapter");
function deny(code) { const error=new Error(code); error.code=code; throw error; }
function exactSafeInteger(v) { return Number.isSafeInteger(v) && v>0; }
function text(v, re) { return typeof v==='string' && re.test(v); }
function equalSecret(a,b) {
 if(typeof a!=="string" || typeof b!=="string" || !a || !b) return false;
 const x=Buffer.from(a), y=Buffer.from(b);
 return x.length===y.length && crypto.timingSafeEqual(x,y);
}
function authenticate({headers,rawBody,env}) {
 if(!env || env.NODE_ENV!=="development" || env.STORVEX_MARKETPLACE_FLW_SANDBOX!=="true" || env.FLUTTERWAVE_LIVE_ENABLED==="true") deny("BE07_DISABLED");
 if(!Buffer.isBuffer(rawBody) || rawBody.length===0 || rawBody.length>65536) deny("BE07_INVALID_BODY");
 const secret=env.STORVEX_MARKETPLACE_FLW_TEST_WEBHOOK_HASH;
 if(typeof secret!=="string" || secret.length<24) deny("BE07_MISSING_WEBHOOK_SECRET");
 if(!headers || !equalSecret(headers["verif-hash"],secret)) deny("BE07_INVALID_WEBHOOK_SIGNATURE");
 let payload;
 try {payload=JSON.parse(rawBody.toString("utf8"));} catch {deny("BE07_INVALID_JSON");}
 if(!payload || Array.isArray(payload) || typeof payload!=="object") deny("BE07_INVALID_PAYLOAD");
 if(payload.event!=="charge.completed" || !payload.data || typeof payload.data!=="object" || Array.isArray(payload.data)) deny("BE07_UNSUPPORTED_EVENT");
 if(!exactSafeInteger(payload.data.id) || !text(payload.data.tx_ref,/^[A-Za-z0-9_-]{12,100}$/)) deny("BE07_INVALID_EVENT_IDENTITY");
 return Object.freeze({transactionId:payload.data.id,reference:payload.data.tx_ref});
}
// Adapter must load and lock an existing order/intent under the expected tenant;
// its returned record is checked again here. Verification must be from provider API,
// not copied from webhook payload.
async function verifyAndQuarantine({headers,rawBody,env={},loadExpected,verifyProvider,recordQuarantine}={}) {
 const event=authenticate({headers,rawBody,env});
 if(typeof loadExpected!=="function" || typeof verifyProvider!=="function" || typeof recordQuarantine!=="function") deny("BE07_MISSING_TRUSTED_DEPENDENCIES");
 const expected=await loadExpected(event.reference);
 if(!expected || expected.reference!==event.reference || !text(expected.tenantId,/^[A-Za-z0-9_-]{1,100}$/) ||
   !text(expected.country,/^[A-Z]{2}$/) || !Object.hasOwn(MARKETS,expected.country) ||
   expected.currency!==MARKETS[expected.country].currency ||
   !exactSafeInteger(expected.amount) || expected.financialOperationsEnabled!==false || expected.status!=="PENDING" ||
   expected.provider!=="FLUTTERWAVE") deny("BE07_EXPECTED_ORDER_DENIED");
 const confirmed=await verifyProvider(event.transactionId);
 // Exact amount: over/underpayment must be handled separately, not silently credited.
 if(!confirmed || confirmed.id!==event.transactionId || confirmed.tx_ref!==expected.reference ||
   confirmed.currency!==expected.currency || confirmed.status!=="successful" ||
   !exactSafeInteger(confirmed.amount) || confirmed.amount!==expected.amount) deny("BE07_PROVIDER_MISMATCH");
 // Strictly quarantined durable audit record only; recorder must be transactional,
 // idempotent and tenant-scoped before production integration. No optimistic success.
 const result=await recordQuarantine(Object.freeze({tenantId:expected.tenantId,reference:expected.reference,providerTransactionId:event.transactionId,country:expected.country,currency:expected.currency,amount:expected.amount}));
 if(!result || result.persisted!==true || (result.disposition!=="NEW" && result.disposition!=="DUPLICATE")) deny("BE07_QUARANTINE_NOT_DURABLE");
 return Object.freeze({status:"QUARANTINED",disposition:result.disposition,credited:false,posted:false,settled:false});
}
module.exports=Object.freeze({authenticate,verifyAndQuarantine});
