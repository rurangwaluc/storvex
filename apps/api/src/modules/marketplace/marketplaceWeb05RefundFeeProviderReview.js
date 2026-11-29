"use strict";
/* STORVEX WEB-05. Trusted GET review only. No database writer, no route, no money release.
 * Expected context must come from a tenant-scoped DB loader. Never accept a caller-supplied response.
 */
const crypto = require('node:crypto');
const ROOT='https://api.flutterwave.com/v3/';
const IDENT=/^[A-Za-z0-9_-]{1,100}$/;
const NUM=/^[1-9][0-9]{0,18}$/;
const REF=/^[A-Za-z0-9_.:/-]{1,256}$/;
const MAX=9223372036854775807n;
function deny(code){const e=new Error(code);e.code=code;throw e;}
function exactMoney(v,zero=false){
  if(typeof v==='number' && !Number.isSafeInteger(v)) deny('WEB05_UNSAFE_AMOUNT');
  if(typeof v!=='number' && typeof v!=='string') deny('WEB05_AMOUNT_INVALID');
  const s=String(v);
  if(!(zero ? /^(0|[1-9][0-9]*)$/ : /^[1-9][0-9]*$/).test(s)) deny('WEB05_AMOUNT_INVALID');
  const n=BigInt(s);if(n>MAX)deny('WEB05_AMOUNT_RANGE');return s;
}
function eq(a,b){const x=Buffer.from(String(a)),y=Buffer.from(String(b));return x.length===y.length&&crypto.timingSafeEqual(x,y);}
function validExpected(e,kind,tenantId,recordId){
  if(!e||typeof e!=='object'||Array.isArray(e)||e.kind!==kind||e.tenantId!==tenantId||e.recordId!==recordId||e.provider!=='FLUTTERWAVE'||e.currency!=='RWF'||e.status!=='AWAITING_PROVIDER_CHECK')deny('WEB05_EXPECTED_NOT_TRUSTED');
  if(!NUM.test(e.providerTransactionId||'') || (kind==='REFUND' && !NUM.test(e.providerRefundId||'')))deny('WEB05_PROVIDER_ID_INVALID');
  if(kind==='REFUND' && !REF.test(e.providerRefundReference||''))deny('WEB05_REFUND_REFERENCE_REQUIRED');
  exactMoney(e.amount);
  if(kind==='FEE' && !['SELLER','PLATFORM'].includes(e.approvedFeeBearer))deny('WEB05_FEE_BEARER_UNAPPROVED');
  return e;
}
function sha(v){return crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');}
async function verifyWeb05RefundOrFee({enabled=false,kind,tenantId,recordId,loadExpected,secretKey,transport,providerResponse}={}){
  if(enabled!==true)deny('WEB05_REVIEW_DISABLED');
  if(providerResponse!==undefined)deny('WEB05_DIRECT_PROVIDER_RESPONSE_REJECTED');
  if(!['REFUND','FEE'].includes(kind)||!IDENT.test(tenantId||'')||!IDENT.test(recordId||'')||typeof loadExpected!=='function'||typeof transport!=='function')deny('WEB05_REVIEW_INPUT_INVALID');
  if(typeof secretKey!=='string'||!/^FLWSECK_[A-Za-z0-9_-]{12,}$/.test(secretKey))deny('WEB05_SECRET_REQUIRED');
  const e=validExpected(await loadExpected(Object.freeze({kind,tenantId,recordId})),kind,tenantId,recordId);
  const endpoint=kind==='REFUND'?`refunds/${e.providerRefundId}`:`transactions/${e.providerTransactionId}/verify`;
  // For refund endpoint, enforce the exact provider-returned refund ID, not the payment transaction ID.
  const response=await transport(Object.freeze({method:'GET',url:ROOT+endpoint,headers:Object.freeze({Authorization:`Bearer ${secretKey}`,Accept:'application/json'})}));
  if(!response||response.status!=='success'||!response.data||typeof response.data!=='object'||Array.isArray(response.data))deny('WEB05_PROVIDER_RESPONSE_INVALID');
  const d=response.data;
  let result;
  if(kind==='REFUND'){
    if(!eq(d.id,e.providerRefundId))deny('WEB05_REFUND_ID_MISMATCH');
    if(!eq(d.transaction_id ?? d.TransactionId,e.providerTransactionId))deny('WEB05_REFUND_TX_MISMATCH');
    if(!eq(d.flw_ref ?? d.FlwRef,e.providerRefundReference))deny('WEB05_REFUND_REFERENCE_MISMATCH');
    if(!['completed-bank-transfer','completed-momo','completed-mpgs','completed-offline','completed-preauth'].includes(d.status))deny('WEB05_REFUND_NOT_FINALLY_PAID');
    if(exactMoney(d.amount_refunded ?? d.AmountRefunded)!==exactMoney(e.amount))deny('WEB05_REFUND_AMOUNT_MISMATCH');
    result={providerRefundId:e.providerRefundId,providerTransactionId:e.providerTransactionId,amount:exactMoney(e.amount),currency:'RWF',providerStatus:'SUCCEEDED'};
  }else{
    if(!eq(d.id,e.providerTransactionId)||!eq(d.tx_ref,e.reference)||d.currency!=='RWF'||d.status!=='successful')deny('WEB05_FEE_TX_MISMATCH');
    if(exactMoney(d.amount)!==exactMoney(e.amount))deny('WEB05_FEE_AMOUNT_MISMATCH');
    const appFee=exactMoney(d.app_fee,true);
    // fee bearer is an independently approved local policy, NEVER inferred from provider response.
    if(d.merchant_fee!==undefined)exactMoney(d.merchant_fee,true);
    if(d.charged_amount!==undefined)exactMoney(d.charged_amount);
    result={providerTransactionId:e.providerTransactionId,feeAmount:appFee,feeBearer:e.approvedFeeBearer,currency:'RWF'};
  }
  const record=Object.freeze({kind,tenantId,recordId,provider:'FLUTTERWAVE',...result,verificationMethod:'PROVIDER_REQUERY',verifiedAt:new Date().toISOString(),payloadSha256:sha(response),releaseAuthorized:false,postingAuthorized:false});
  return Object.freeze({...record,reviewDigestSha256:sha(record)});
}
module.exports=Object.freeze({verifyWeb05RefundOrFee});
