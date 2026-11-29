'use strict';
/* WEB-05: dormant, read-only contract for independently approved fee terms.
 * This module is deliberately NOT wired to a worker or route. The referenced
 * DB routine is not yet deployed/granted. Fail closed until PG acceptance.
 */
const ID=/^[A-Za-z0-9_-]{1,100}$/;
const POS=/^[1-9][0-9]{0,18}$/;
const REF=/^[A-Za-z0-9_.:/-]{1,256}$/;
const MAX=9223372036854775807n;
function deny(){const e=new Error('WEB05_FEE_POLICY_NOT_AUTHORIZED');e.code=e.message;throw e;}
function createWeb05ApprovedFeeExpected({enabled=false,db}={}) {
  return Object.freeze({
    async load({kind,tenantId,recordId}={}) {
      if(enabled!==true||kind!=='FEE'||typeof tenantId!=='string'||!ID.test(tenantId)||
         typeof recordId!=='string'||!ID.test(recordId)||typeof db?.$queryRaw!=='function')deny();
      // Only an independently reviewed, restricted SECURITY DEFINER routine may
      // supply this JSON. It must recheck current_user, RLS and tenant binding.
      const rows=await db.$queryRaw`
        SELECT public."marketplaceWeb05LoadApprovedFeeExpected"(${tenantId},${recordId}) AS expected
      `;
      if(!Array.isArray(rows)||rows.length!==1)deny();
      const e=rows[0]?.expected;
      if(!e||typeof e!=='object'||Array.isArray(e)||e.kind!=='FEE'||
        e.tenantId!==tenantId||e.recordId!==recordId||e.transactionId!==recordId||
        !ID.test(e.transactionId)||e.provider!=='FLUTTERWAVE'||e.currency!=='RWF'||
        e.status!=='AWAITING_PROVIDER_CHECK'||!POS.test(e.providerTransactionId||'')||
        !POS.test(e.amount||'')||BigInt(e.amount)>MAX||!REF.test(e.reference||'')||
        !ID.test(e.policyId||'')||e.commissionRateBps!==500||
        e.policyStatus!=='APPROVED'||e.approvedFeeBearer!=='SELLER'||
        e.feeMeasurement!=='VERIFIED_PROVIDER_ACTUAL'||
        e.ledgerReleaseAuthorized!==false)deny();
      return Object.freeze({kind:'FEE',tenantId,recordId,transactionId:recordId,
        provider:'FLUTTERWAVE',currency:'RWF',status:'AWAITING_PROVIDER_CHECK',
        providerTransactionId:e.providerTransactionId,amount:e.amount,
        reference:e.reference,policyId:e.policyId,commissionRateBps:500,
        policyStatus:'APPROVED',approvedFeeBearer:'SELLER'});
    }
  });
}
module.exports=Object.freeze({createWeb05ApprovedFeeExpected});
