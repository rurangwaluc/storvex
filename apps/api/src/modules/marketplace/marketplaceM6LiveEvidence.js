'use strict';
/** M6 production v3 payment evidence boundary. UNMOUNTED. Read/review only.
 * No ledger posting, settlement assertion, HTTP route, or payout.
 */
const {createHash, timingSafeEqual} = require('node:crypto');
const REF=/^[A-Za-z0-9_-]{12,100}$/;
const ID=/^[1-9][0-9]{0,18}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MONEY=/^(0|[1-9][0-9]*)$/;
const MAX=9223372036854775807n;
function deny(code){throw Object.assign(new Error(code),{code});}
function integer(v,{positive=false}={}){
  if (!(typeof v==='string'||typeof v==='number') ||
      (typeof v==='number'&&!Number.isSafeInteger(v)) || !MONEY.test(String(v))) deny('M6_LIVE_MONEY_INVALID');
  const n=BigInt(v); if(n>MAX||(positive&&n===0n)) deny('M6_LIVE_MONEY_INVALID'); return n;
}
function readiness(env){
  if(env?.NODE_ENV!=='production'||env.STORVEX_M6_LIVE_PILOT_ENABLED!=='true'||
    env.FLUTTERWAVE_LIVE_ENABLED!=='true'||env.STORVEX_MARKETPLACE_FLW_SANDBOX==='true'||
    !UUID.test(env.STORVEX_M6_LIVE_PILOT_TENANT_ID||'')||
    !/^FLWSECK-(?!TEST-)[A-Za-z0-9_-]{8,}$/.test(env.STORVEX_MARKETPLACE_FLW_LIVE_SECRET||''))
    deny('M6_LIVE_EVIDENCE_DISABLED');
}
function committed(v,env,id){
  if(!v||v.source!=='RESTRICTED_POSTGRES_COMMITTED_CUSTODY'||
    v.tenantId!==env.STORVEX_M6_LIVE_PILOT_TENANT_ID||!UUID.test(v.tenantId||'')||
    v.provider!=='FLUTTERWAVE'||v.countryCode!=='RW'||v.currency!=='RWF'||
    v.policyApproved!==true||v.commissionRateBps!==300||v.commissionBaseKind!=='ITEM_SUBTOTAL'||
    v.sellerBearsProviderFee!==true||v.stockReserved!==true||
    v.payoutAuthorized!==false||v.financialReleaseAuthorized!==false||
    v.idempotencyReserved!==true||!REF.test(v.reference||'')||
    !ID.test(String(v.transactionId||''))||String(v.transactionId)!==String(id))
    deny('M6_LIVE_CUSTODY_DENIED');
  integer(v.amount,{positive:true});
  return v;
}
function safeEqual(a,b){
 if(typeof a!=='string'||typeof b!=='string'||!a||!b)return false;
 const x=Buffer.from(a),y=Buffer.from(b);
 return x.length===y.length&&timingSafeEqual(x,y);
}
function authenticateLiveWebhook({headers,rawBody,env}={}){
 readiness(env);
 if(!Buffer.isBuffer(rawBody)||rawBody.length===0||rawBody.length>65536)deny('M6_LIVE_WEBHOOK_BODY_DENIED');
 // Flutterwave v3 verif-hash, NOT the different v4 flutterwave-signature HMAC scheme.
 const secret=env.STORVEX_MARKETPLACE_FLW_LIVE_WEBHOOK_HASH;
 if(typeof secret!=='string'||secret.length<24||!safeEqual(headers?.['verif-hash'],secret))
   deny('M6_LIVE_WEBHOOK_AUTH_DENIED');
 let p;try{p=JSON.parse(rawBody.toString('utf8'));}catch{deny('M6_LIVE_WEBHOOK_BODY_DENIED');}
 if(!p||Array.isArray(p)||p.event!=='charge.completed'||!p.data||
   !Number.isSafeInteger(p.data.id)||p.data.id<=0||!ID.test(String(p.data.id))||
   !REF.test(p.data.tx_ref||''))deny('M6_LIVE_WEBHOOK_EVENT_DENIED');
 // Ignore webhook-provided amount, tenant, payment status, fee and split.
 return Object.freeze({transactionId:String(p.data.id),reference:p.data.tx_ref});
}
async function verifyLiveTransaction({env={},expected,transport,transactionId}={}){
 readiness(env);
 if(!ID.test(String(transactionId||'')))deny('M6_LIVE_ID_INVALID');
 committed(expected,env,transactionId);
 if(typeof transport!=='function')deny('M6_LIVE_TRANSPORT_REQUIRED');
 let response;
 try{response=await transport(`https://api.flutterwave.com/v3/transactions/${transactionId}/verify`,{
   method:'GET',redirect:'error',cache:'no-store',
   headers:{Authorization:`Bearer ${env.STORVEX_MARKETPLACE_FLW_LIVE_SECRET}`,Accept:'application/json'}
 });}catch{deny('M6_LIVE_PROVIDER_UNAVAILABLE');}
 if(!response||response.ok!==true||!/^application\/json(?:\s*;|$)/i.test(response.headers?.get?.('content-type')||''))
   deny('M6_LIVE_PROVIDER_UNTRUSTED');
 const length=response.headers?.get?.('content-length');
 if(length&&/^\d+$/.test(length)&&Number(length)>131072)deny('M6_LIVE_PROVIDER_UNTRUSTED');
 let raw;try{raw=await response.text();}catch{deny('M6_LIVE_PROVIDER_UNTRUSTED');}
 if(typeof raw!=='string'||Buffer.byteLength(raw)>131072)deny('M6_LIVE_PROVIDER_UNTRUSTED');
 let body;try{body=JSON.parse(raw);}catch{deny('M6_LIVE_PROVIDER_UNTRUSTED');}
 const d=body?.data;
 if(body?.status!=='success'||!d||typeof d!=='object'||Array.isArray(d)||
   String(d.id)!==String(transactionId)||d.tx_ref!==expected.reference||
   d.currency!=='RWF'||d.status!=='successful'||
   integer(d.amount,{positive:true})!==integer(expected.amount,{positive:true})||
   integer(d.charged_amount,{positive:true})!==integer(expected.amount,{positive:true}))
   deny('M6_LIVE_PROVIDER_MISMATCH');
 // Fee evidence is not optional or implicitly zero. Do not treat amount_settled
 // as proof of final bank settlement; it is payment verification metadata.
 const fee=integer(d.app_fee), merchantFee=integer(d.merchant_fee), net=integer(d.amount_settled);
 if(merchantFee!==0n||fee+net!==integer(expected.amount,{positive:true}))deny('M6_LIVE_FEE_MISMATCH');
 const commission=(integer(expected.commissionBase,{positive:true})*300n+5000n)/10000n;
 if(integer(expected.commissionAmount)!==commission||
   integer(expected.sellerEntitlement)!==integer(expected.amount,{positive:true})-fee-commission)
   deny('M6_LIVE_ALLOCATION_MISMATCH');
 return Object.freeze({source:'FLUTTERWAVE_V3_LIVE_AUTHENTICATED_GET',tenantId:expected.tenantId,
   reference:expected.reference,providerTransactionId:String(transactionId),currency:'RWF',
   amount:String(expected.amount),providerFeeAmount:String(fee),providerNetAmount:String(net),
   commissionAmount:String(commission),sellerEntitlement:String(expected.sellerEntitlement),
   evidenceSha256:createHash('sha256').update(raw).digest('hex'),
   paymentVerifiedByProvider:true,settlementReconciled:false,financialReleaseAuthorized:false,
   postingAuthorized:false,payoutAuthorized:false});
}
async function reviewLiveWebhook({env={},headers,rawBody,loadCommitted,transport,recordEvidence}={}){
 const event=authenticateLiveWebhook({env,headers,rawBody});
 if(typeof loadCommitted!=='function'||typeof recordEvidence!=='function')deny('M6_LIVE_TRUSTED_DEPENDENCIES_REQUIRED');
 const expected=await loadCommitted(event.reference);
 if(!expected||expected.reference!==event.reference)deny('M6_LIVE_CUSTODY_DENIED');
 const evidence=await verifyLiveTransaction({env,expected,transport,transactionId:event.transactionId});
 const result=await recordEvidence(evidence); // caller's restricted, transactional & idempotent DB recorder
 if(!result||result.persisted!==true||!['NEW','DUPLICATE'].includes(result.disposition)||
   result.financialReleaseAuthorized!==false||result.payoutAuthorized!==false)
   deny('M6_LIVE_EVIDENCE_NOT_DURABLE');
 return Object.freeze({state:'REVIEW_ONLY',disposition:result.disposition,paymentVerifiedByProvider:true,
   ledgerPosted:false,settlementReconciled:false,financialReleaseAuthorized:false,payoutAuthorized:false});
}
module.exports=Object.freeze({authenticateLiveWebhook,verifyLiveTransaction,reviewLiveWebhook});
