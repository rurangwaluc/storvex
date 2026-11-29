"use strict";
/* Only callable within a transaction that already assumed and attested the
 * restricted custody runtime role. Function results are hints; the custody
 * writer independently rechecks tenant, record, provider and amount.
 */
const ID=/^[A-Za-z0-9_-]{1,100}$/;
const PID=/^[1-9][0-9]{0,18}$/;
const AMT=/^[1-9][0-9]{0,18}$/;
function refuse(){throw new Error('WEB05_EXPECTED_RECORD_UNAVAILABLE');}
function createWeb05TrustedExpectedLoader(tx){
  if(typeof tx?.$queryRaw!=='function') refuse();
  return async function loadExpected({kind,tenantId,recordId}={}){
    if(!['PAYMENT','TRANSFER'].includes(kind) || !ID.test(tenantId||'') || !ID.test(recordId||'')) refuse();
    const rows=await tx.$queryRaw`
      SELECT public."marketplaceWeb05LoadExpected"(${kind},${tenantId},${recordId}) AS expected
    `;
    if(!Array.isArray(rows)||rows.length!==1) refuse();
    const r=rows[0]?.expected;
    if(!r || r.kind!==kind || r.tenantId!==tenantId || r.recordId!==recordId ||
       r.provider!=='FLUTTERWAVE'||r.currency!=='RWF'||
       r.status!=='AWAITING_PROVIDER_CHECK'||!PID.test(r.providerId||'')||
       typeof r.reference!=='string'||!(/^[A-Za-z0-9_./:-]{1,150}$/).test(r.reference)||
       typeof r.amount!=='string'||!AMT.test(r.amount)||BigInt(r.amount)>((1n<<63n)-1n)) refuse();
    return Object.freeze({kind,tenantId,recordId,provider:r.provider,providerId:r.providerId,
      reference:r.reference,currency:r.currency,amount:r.amount,status:r.status});
  };
}
module.exports=Object.freeze({createWeb05TrustedExpectedLoader});
