"use strict";
// BE-09: authenticated READ-ONLY verification. No HTTP POST, payout or live activation.
// v3 API contract only; intentionally never import subscription billing integrations.
const crypto = require("node:crypto");
const API = "https://api.flutterwave.com/v3";
const MAX = BigInt("9223372036854775807");
function fail(code) { const err = new Error(code); err.code=code; throw err; }
function ident(value) { if (typeof value!=="string" || !/^[A-Za-z0-9_-]{1,100}$/.test(value)) fail("BE09_INVALID_IDENTITY"); return value; }
function money(value) { if (!/^(0|[1-9][0-9]*)$/.test(String(value)) || typeof value === "number" && !Number.isSafeInteger(value)) fail("BE09_INVALID_MONEY"); const n=BigInt(value); if(n>MAX) fail("BE09_INVALID_MONEY"); return n; }
function equal(a,b) { const x=Buffer.from(String(a)),y=Buffer.from(String(b)); return x.length===y.length && crypto.timingSafeEqual(x,y); }
function verifyWebhookV3(rawBody,signature,secret) {
  if(!Buffer.isBuffer(rawBody) || !rawBody.length || typeof secret!=="string" || secret.length<16 || typeof signature!=="string") fail("BE09_WEBHOOK_UNTRUSTED");
  const actual=crypto.createHmac("sha256",secret).update(rawBody).digest("base64");
  if(!equal(signature,actual)) fail("BE09_WEBHOOK_UNTRUSTED");
  return true;
}
function verifyWebhookV3Legacy(header,secret) {
  if(typeof header!=="string" || typeof secret!=="string" || secret.length<16 || !equal(header,secret)) fail("BE09_WEBHOOK_UNTRUSTED");
  return true;
}
function validateExpected(expected) {
  if(!expected || typeof expected!=="object") fail("BE09_EXPECTATION_REQUIRED");
  ident(expected.tenantId); ident(expected.transactionId);
  if(!/^[0-9]+$/.test(String(expected.providerTransactionId))) fail("BE09_PROVIDER_ID_REQUIRED");
  if(expected.currency!=="RWF" || expected.provider!=="FLUTTERWAVE") fail("BE09_MARKET_DISABLED");
  const amount=money(expected.amount);
  if(amount===0n) fail("BE09_INVALID_MONEY");
  return amount;
}
function exactRecord(row,expected,kind) {
  if(!row || typeof row!=="object") fail("BE09_PROVIDER_DATA_INVALID");
  if(!equal(String(row.transaction_id ?? row.TransactionId ?? row.tx_id ?? ""),String(expected.providerTransactionId))) fail("BE09_TRANSACTION_MISMATCH");
  if(!equal(String(row.id),String(expected.providerRecordId))) fail("BE09_RECORD_MISMATCH");
  const returned=money(kind==="REFUND"?(row.amount_refunded ?? row.AmountRefunded):row.amount);
  if(returned!==money(expected.amount)) fail("BE09_AMOUNT_MISMATCH");
  if(row.currency != null && row.currency!==expected.currency) fail("BE09_CURRENCY_MISMATCH");
  if(expected.flwRef && !equal(row.flw_ref ?? row.FlwRef ?? "",expected.flwRef)) fail("BE09_REFERENCE_MISMATCH");
  return row;
}
async function providerGet({path,secretKey,transport}) {
  if(typeof transport!=="function" || typeof secretKey!=="string" || !secretKey.startsWith("FLWSECK_") || secretKey.length<20) fail("BE09_PROVIDER_CONFIGURATION_MISSING");
  // transport must be injected by a trusted worker. This module never performs network requests by itself.
  const result=await transport(Object.freeze({method:"GET",url:API+path,headers:Object.freeze({Authorization:`Bearer ${secretKey}`,Accept:"application/json"})}));
  if(!result || result.status!=="success" || !result.data) fail("BE09_PROVIDER_RESPONSE_UNTRUSTED");
  return result.data;
}
async function verifyRefundReadOnly({expected,secretKey,transport}) {
  validateExpected(expected);
  if(!/^[0-9]+$/.test(String(expected.providerRecordId))) fail("BE09_PROVIDER_ID_REQUIRED");
  const row=exactRecord(await providerGet({path:`/refunds/${expected.providerRecordId}`,secretKey,transport}),expected,"REFUND");
  // Flutterwave docs: 'completed' is not sufficient evidence of customer disbursement.
  const final=new Set(["completed-bank-transfer","completed-momo","completed-mpgs","completed-offline","completed-preauth"]);
  if(!final.has(row.status)) fail("BE09_REFUND_NOT_FINAL");
  return Object.freeze({kind:"REFUND",tenantId:expected.tenantId,transactionId:expected.transactionId,providerRecordId:String(row.id),amount:money(expected.amount).toString(),currency:"RWF",status:row.status,source:"FLUTTERWAVE_AUTHENTICATED_READ",postingAuthorized:false});
}
async function verifyChargebackReadOnly({expected,secretKey,transport}) {
  validateExpected(expected);
  if(!/^[0-9]+$/.test(String(expected.providerRecordId))) fail("BE09_PROVIDER_ID_REQUIRED");
  const data=await providerGet({path:`/chargebacks?id=${encodeURIComponent(expected.providerRecordId)}&currency=RWF`,secretKey,transport});
  if(!Array.isArray(data)) fail("BE09_PROVIDER_RESPONSE_UNTRUSTED");
  const matches=data.filter(x=>String(x.id)===String(expected.providerRecordId));
  if(matches.length!==1) fail("BE09_PROVIDER_RECORD_NOT_UNIQUE");
  const row=exactRecord(matches[0],expected,"CHARGEBACK");
  if(!["won","lost","reversed"].includes(row.status)) fail("BE09_CHARGEBACK_NOT_FINAL");
  return Object.freeze({kind:"CHARGEBACK",tenantId:expected.tenantId,transactionId:expected.transactionId,providerRecordId:String(row.id),amount:money(expected.amount).toString(),currency:"RWF",status:row.status,source:"FLUTTERWAVE_AUTHENTICATED_READ",postingAuthorized:false,reviewRequired:true});
}
module.exports=Object.freeze({verifyWebhookV3,verifyWebhookV3Legacy,verifyRefundReadOnly,verifyChargebackReadOnly});
