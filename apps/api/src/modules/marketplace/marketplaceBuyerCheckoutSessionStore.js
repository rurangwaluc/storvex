'use strict';
// All writes go through fixed, SECURITY DEFINER TEST functions as a dedicated
// non-privileged login; never through shared Prisma or arbitrary SQL.
const QUERIES=Object.freeze({
 claim:'SELECT public."marketplaceBuyerTestCheckoutClaim"($1,$2,$3,$4) AS result',
 confirm:'SELECT public."marketplaceBuyerTestCheckoutConfirm"($1,$2,$3,$4,$5) AS result',
 quarantine:'SELECT public."marketplaceBuyerTestCheckoutQuarantine"($1,$2,$3,$4) AS result'
});
function deny(){throw Object.assign(new Error('CHECKOUT_SESSION_STORE_UNAVAILABLE'),{code:'CHECKOUT_SESSION_STORE_UNAVAILABLE'});}
function createCheckoutSessionStore({execute,diagnostics=false}={}){
 if(typeof execute!=='function')deny();
 const read=async(kind,k,url)=>{
  if(!k||!['tenantId','intentId','attemptId','reference'].every(n=>typeof k[n]==='string'&&k[n].length>=1&&k[n].length<=160))deny();
  const args=[k.tenantId,k.intentId,k.attemptId,k.reference];
  if(kind==='confirm'){
   if(typeof url!=='string'||url.length>2048)deny();args.push(url);
  }
  let rows;
  try{rows=await execute({sql:QUERIES[kind],params:args});}catch(err){
   if(diagnostics===true){
     const code=err?.code ?? err?.cause?.code;
     const message=err?.message ?? err?.cause?.message;
     console.error('[STORVEX TEST SQL execution]',{
       operation:kind,
       sqlstate:typeof code==='string' && /^[A-Z0-9]{5}$/.test(code)
         ? code : 'UNKNOWN',
       reason:message==='CHECKOUT_URL_DENIED'
         ? 'CHECKOUT_URL_DENIED'
         : message==='CHECKOUT_CONFIRM_DENIED'
         ? 'CHECKOUT_CONFIRM_DENIED'
         : 'OTHER_SQL_ERROR'
     });
   }
   deny();
  }
  if(!Array.isArray(rows)||rows.length!==1||!rows[0]?.result||typeof rows[0].result!=='object')deny();
  const v=rows[0].result;
  if(v.committed!==true||(kind!=='quarantine'&&(v.tenantId!==k.tenantId||v.attemptId!==k.attemptId||v.reference!==k.reference)))deny();
  return Object.freeze(v);
 };
 return Object.freeze({claim:k=>read('claim',k),confirm:k=>read('confirm',k,k.checkoutUrl),quarantine:k=>read('quarantine',k)});
}
module.exports=Object.freeze({createCheckoutSessionStore,QUERIES});
