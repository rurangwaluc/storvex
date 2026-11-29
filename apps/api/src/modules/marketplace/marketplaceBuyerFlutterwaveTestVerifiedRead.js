'use strict';
// Authenticated Flutterwave v3 TEST read; never posts ledger, marks PAID, or settles.
const {createHash}=require('node:crypto');
const BASE = 'https://api.flutterwave.com/v3/transactions/';
function fail(code) { const e = new Error(code); e.code=code; throw e; }
const REF = /^[A-Za-z0-9_-]{12,100}$/;
function money(v) {
  if ((typeof v !== 'string' && typeof v !== 'number') ||
      (typeof v==='number' && !Number.isSafeInteger(v)) ||
      !/^[1-9][0-9]*$/.test(String(v))) fail('SVX_FLW_MONEY_INVALID');
  return BigInt(v);
}
function trustedExpected(v) {
  if(!v || v.source !== 'RESTRICTED_POSTGRES_COMMITTED_CUSTODY' ||
    v.provider !== 'FLUTTERWAVE' || v.countryCode !== 'RW' || v.currency !== 'RWF' ||
    !['PROCESSING','PAID'].includes(v.intentStatus) ||
    !['PENDING','VERIFIED'].includes(v.attemptStatus) ||
    !REF.test(v.reference||'') || !/^[1-9][0-9]{0,18}$/.test(String(v.transactionId||'')) ||
    v.providerFeeVerified !== false || v.postingAuthorized !== false ||
    v.payoutAuthorized !== false || v.stockReserved !== true ||
    v.policyApproved !== true) fail('SVX_FLW_CUSTODY_REQUIRED');
  money(v.amount);
  return v;
}
async function readVerifiedTestCharge({expected, env = {}, fetchImpl = globalThis.fetch} = {}) {
  trustedExpected(expected);
  if(env.NODE_ENV !== 'development' || env.STORVEX_MARKETPLACE_FLW_SANDBOX !== 'true' ||
    env.FLUTTERWAVE_LIVE_ENABLED === 'true' ||
    !/^FLWSECK_TEST-[A-Za-z0-9_-]{8,}$/.test(env.STORVEX_MARKETPLACE_FLW_TEST_SECRET||'') ||
    typeof fetchImpl !== 'function') fail('SVX_FLW_TEST_ONLY');
  const ac = new AbortController();
  const timeout = setTimeout(()=>ac.abort(), 8000);
  let response;
  try {
    response = await fetchImpl(BASE+expected.transactionId+'/verify', {
      method:'GET', redirect:'error', cache:'no-store', signal:ac.signal,
      headers:{Authorization:'Bearer '+env.STORVEX_MARKETPLACE_FLW_TEST_SECRET, Accept:'application/json'}
    });
    if(!response || response.ok !== true ||
      !/^application\/json(?:\s*;|$)/i.test(response.headers?.get?.('content-type')||''))
      fail('SVX_FLW_RESPONSE_UNTRUSTED');
    const len=response.headers?.get?.('content-length');
    if(len!=null && /^\d+$/.test(len) && Number(len)>131072) fail('SVX_FLW_RESPONSE_TOO_LARGE');
    if(typeof response.text !== 'function') fail('SVX_FLW_RESPONSE_UNTRUSTED');
    const raw=await response.text();
    if(typeof raw!=='string' || Buffer.byteLength(raw)>131072) fail('SVX_FLW_RESPONSE_TOO_LARGE');
    let body; try {body=JSON.parse(raw);}catch{fail('SVX_FLW_JSON_INVALID');}
    if(body?.status !== 'success' || !body.data || typeof body.data !== 'object') fail('SVX_FLW_RESPONSE_UNTRUSTED');
    const data=body.data;
    if(String(data.id)!==String(expected.transactionId) ||
      data.tx_ref!==expected.reference || data.currency!=='RWF' ||
      data.status!=='successful' || money(data.amount)!==money(expected.amount))
      fail('SVX_FLW_PAYMENT_MISMATCH');
    // Flutterwave documents app_fee, merchant_fee, charged_amount and
    // amount_settled as separate provider fields. Absence, fractional RWF,
    // or inconsistent settlement is NOT an implicit zero fee.
    const feeValue = (value) => {
      if ((typeof value !== 'string' && typeof value !== 'number') ||
          (typeof value === 'number' && !Number.isSafeInteger(value)) ||
          !/^(0|[1-9][0-9]*)$/.test(String(value))) return null;
      const n = BigInt(value);
      return n <= 9223372036854775807n ? n : null;
    };
    const fee = feeValue(data.app_fee);
    const merchantFee = feeValue(data.merchant_fee);
    const charged = feeValue(data.charged_amount);
    const settled = feeValue(data.amount_settled);
    const total = money(data.amount);
    // A zero merchant_fee alone does not prove the seller's fee terms.
    const feeReconciled = fee !== null && merchantFee === 0n &&
      charged === total && settled !== null && settled + fee === total;
    // Digest the exact authenticated GET response bytes.
    // Timestamp records when this server verified the response.
    // These values are evidence metadata, not independent proof
    // of payment, fee settlement or financial release.
    const providerPayloadSha256=createHash('sha256')
      .update(raw,'utf8').digest('hex');
    const providerVerifiedAt=new Date().toISOString();
    return Object.freeze({provider:'FLUTTERWAVE',providerTransactionId:String(data.id),
      reference:data.tx_ref, amount:total.toString(), currency:'RWF',
      providerStatus:data.status, evidenceSource:'FLUTTERWAVE_V3_AUTHENTICATED_GET',
      providerPayloadSha256,providerVerifiedAt,
      providerPaymentVerified:true, providerFeeVerified:feeReconciled,
      providerFeeAmount:feeReconciled ? fee.toString() : null,
      providerSettlementAmount:feeReconciled ? settled.toString() : null,
      feeReconciliationRequired:!feeReconciled,
      quarantineRequired:true, financialPostingAuthorized:false,
      payoutAuthorized:false, ledgerPosted:false});
  } catch(e) {
    if(e?.code?.startsWith('SVX_FLW_')) throw e;
    fail('SVX_FLW_NETWORK_UNAVAILABLE');
  } finally { clearTimeout(timeout); }
}
module.exports = Object.freeze({readVerifiedTestCharge});
