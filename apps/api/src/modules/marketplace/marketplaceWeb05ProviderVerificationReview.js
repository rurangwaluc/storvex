"use strict";
/* WEB-05 independent provider re-query boundary (read-only).
 * This is NOT evidence custody, an API route, a payout executor, or posting authority.
 * A trusted worker must load expected identifiers from tenant-bound immutable DB records.
 * Never accept expected values from a browser/webhook without that trusted lookup.
 * No network occurs unless enabled and an explicit trusted transport is supplied.
 */
const crypto = require('node:crypto');
const ROOT = 'https://api.flutterwave.com/v3';
const MAX = 9223372036854775807n;
const IDENT = /^[A-Za-z0-9_-]{1,100}$/;
const REF = /^[A-Za-z0-9_./:-]{1,150}$/;
const NUMID = /^[1-9][0-9]{0,18}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T/;
function reject(code) { const e = new Error(code); e.code = code; throw e; }
function check(s, re, code) { if (typeof s !== 'string' || !re.test(s)) reject(code); return s; }
function amount(v) {
  // Payment amounts are integer minor units only. No floating point conversion.
  if (typeof v !== 'string' || !/^[1-9][0-9]*$/.test(v)) reject('WEB05_AMOUNT_INVALID');
  const n = BigInt(v); if (n > MAX) reject('WEB05_AMOUNT_INVALID'); return n;
}
function providerAmount(v) {
  if (typeof v !== 'number' && typeof v !== 'string') reject('WEB05_PROVIDER_AMOUNT_INVALID');
  if (typeof v === 'number' && (!Number.isSafeInteger(v) || v < 1)) reject('WEB05_PROVIDER_AMOUNT_INVALID');
  const s=String(v);
  if (!/^[1-9][0-9]*$/.test(s)) reject('WEB05_PROVIDER_AMOUNT_INVALID');
  return amount(s);
}
function exact(a,b) {
  const x=Buffer.from(a), y=Buffer.from(b);
  return x.length===y.length && crypto.timingSafeEqual(x,y);
}
function expectedCommon(expected,kind) {
  if (!expected || typeof expected !== 'object' || Array.isArray(expected)) reject('WEB05_EXPECTED_MISSING');
  check(expected.tenantId,IDENT,'WEB05_TENANT_INVALID');
  check(expected.recordId,IDENT,'WEB05_RECORD_INVALID');
  check(expected.providerId,NUMID,'WEB05_PROVIDER_ID_INVALID');
  check(expected.reference,REF,'WEB05_REFERENCE_INVALID');
  if (expected.provider !== 'FLUTTERWAVE' || expected.currency !== 'RWF') reject('WEB05_PROVIDER_OR_CURRENCY_UNSUPPORTED');
  if (expected.kind !== kind || expected.status !== 'AWAITING_PROVIDER_CHECK') reject('WEB05_EXPECTED_NOT_ELIGIBLE');
  return amount(expected.amount);
}
async function read({enabled=false,kind,expected,secretKey,transport,providerResponse}={}) {
  if (enabled !== true) reject('WEB05_VERIFIER_DISABLED');
  if (providerResponse !== undefined) reject('WEB05_UNTRUSTED_PROVIDER_INPUT');
  if (!['PAYMENT','TRANSFER'].includes(kind)) reject('WEB05_KIND_INVALID');
  const expectedAmount=expectedCommon(expected,kind);
  if (typeof secretKey !== 'string' || !/^FLWSECK_[A-Za-z0-9_-]{12,}$/.test(secretKey)) reject('WEB05_SECRET_REQUIRED');
  if (typeof transport !== 'function') reject('WEB05_TRANSPORT_REQUIRED');
  const path=kind==='PAYMENT' ? `transactions/${expected.providerId}/verify` : `transfers/${expected.providerId}`;
  // Only GET; no URL, headers, or method are constructed from browser input.
  const result=await transport(Object.freeze({method:'GET',url:`${ROOT}/${path}`,headers:Object.freeze({Authorization:`Bearer ${secretKey}`,Accept:'application/json'})}));
  if (!result || result.status !== 'success' || !result.data || typeof result.data !== 'object' || Array.isArray(result.data)) reject('WEB05_PROVIDER_RESPONSE_INVALID');
  const row=result.data;
  if (!NUMID.test(String(row.id)) || !exact(String(row.id),expected.providerId)) reject('WEB05_PROVIDER_ID_MISMATCH');
  if (!exact(String(kind==='PAYMENT'?row.tx_ref:row.reference),expected.reference)) reject('WEB05_REFERENCE_MISMATCH');
  if (row.currency !== expected.currency) reject('WEB05_CURRENCY_MISMATCH');
  if (providerAmount(row.amount)!==expectedAmount) reject('WEB05_AMOUNT_MISMATCH');
  if (kind==='PAYMENT' && row.status !== 'successful') reject('WEB05_PAYMENT_NOT_SUCCESSFUL');
  // Rwanda Flutterwave docs demonstrate uppercase SUCCESSFUL; case normalized but no other status permitted.
  if (kind==='TRANSFER' && !['SUCCESSFUL','successful'].includes(row.status)) reject('WEB05_TRANSFER_NOT_SUCCESSFUL');
  // Hash the parsed provider response returned by the trusted GET transport;
  // reviewDigestSha256 below is NOT a provider-response digest.
  const providerResponseSha256=crypto.createHash('sha256').update(JSON.stringify(result)).digest('hex');
  const at=new Date().toISOString();
  const review=Object.freeze({kind,tenantId:expected.tenantId,recordId:expected.recordId,provider:'FLUTTERWAVE',providerId:expected.providerId,reference:expected.reference,currency:'RWF',amount:expectedAmount.toString(),verifiedAt:at,source:'AUTHENTICATED_PROVIDER_GET',financialReleaseAuthorized:false,postingAuthorized:false,providerResponseStored:false,providerResponseSha256});
  const digest=crypto.createHash('sha256').update(JSON.stringify(review)).digest('hex');
  return Object.freeze({...review,reviewDigestSha256:digest});
}
async function verifyProviderReview({kind,loadExpected,tenantId,recordId,enabled=false,secretKey,transport,providerResponse}={}) {
  if (enabled !== true) reject('WEB05_VERIFIER_DISABLED');
  check(tenantId,IDENT,'WEB05_TENANT_INVALID'); check(recordId,IDENT,'WEB05_RECORD_INVALID');
  if (typeof loadExpected !== 'function') reject('WEB05_TRUSTED_LOADER_REQUIRED');
  if (providerResponse !== undefined) reject('WEB05_UNTRUSTED_PROVIDER_INPUT');
  const expected=await loadExpected(Object.freeze({kind,tenantId,recordId}));
  if (!expected || expected.tenantId!==tenantId || expected.recordId!==recordId) reject('WEB05_TENANT_OR_RECORD_CONFLICT');
  return read({enabled,kind,expected,secretKey,transport});
}
module.exports=Object.freeze({verifyProviderReview});
