"use strict";
// Quarantine-only durable recorder adapter. Database writes are delegated to a
// restricted function; the public application role must never receive table DML.
const ID=/^[A-Za-z0-9_-]{1,100}$/;
const REF=/^[A-Za-z0-9_-]{12,100}$/;
function deny(){const e=new Error('BE07_EVENT_STORE_DENIED');e.code='BE07_EVENT_STORE_DENIED';throw e;}
function valid(v,re){return typeof v==='string'&&re.test(v);}
function asRow(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).sort().join(',')!=='amount,country,currency,providerTransactionId,reference,tenantId')deny();
 const {tenantId,reference,providerTransactionId,country,currency,amount}=input;
 if(!valid(tenantId,ID)||!valid(reference,REF)||!Number.isSafeInteger(providerTransactionId)||providerTransactionId<=0||!valid(country,/^[A-Z]{2}$/)||!valid(currency,/^[A-Z]{3}$/)||!Number.isSafeInteger(amount)||amount<=0)deny();
 return [tenantId,reference,String(providerTransactionId),country,currency,amount];
}
function createQuarantineRecorder({transaction,roleVerified=false}={}){
 if(!transaction||typeof transaction.$queryRawUnsafe!=='function'||roleVerified!==true)deny();
 return async function recordQuarantine(event){
  const args=asRow(event);
  let rows;
  try {rows=await transaction.$queryRawUnsafe('SELECT * FROM public."marketplaceQuarantineFlutterwaveEvent"($1,$2,$3,$4,$5,$6)',...args);} catch {deny();}
  if(!Array.isArray(rows)||rows.length!==1||typeof rows[0]?.disposition!=='string'||!['NEW','DUPLICATE'].includes(rows[0].disposition))deny();
  return Object.freeze({persisted:true,disposition:rows[0].disposition});
 };
}
module.exports=Object.freeze({createQuarantineRecorder});
