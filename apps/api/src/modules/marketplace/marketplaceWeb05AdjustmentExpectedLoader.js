'use strict';
/* WEB-05: read-only REFUND expected-record loader.
 * Local refund state is ONLY an expected assertion; the provider GET must still
 * independently prove the refund. No custody write, posting, or money release.
 * FEE intentionally unavailable until an independently approved bearer exists.
 */
const ID=/^[A-Za-z0-9_-]{1,100}$/;
const NUM=/^[1-9][0-9]{0,18}$/;
const REF=/^[A-Za-z0-9_.:/-]{1,256}$/;
const MAX=9223372036854775807n;
function fail(code='WEB05_EXPECTED_UNAVAILABLE'){const e=new Error(code);e.code=code;throw e;}
function money(v) {if(typeof v!=='bigint'&&typeof v!=='string')fail();const s=String(v);if(!NUM.test(s)||BigInt(s)>MAX)fail();return s;}
function createWeb05AdjustmentExpectedLoader(tx){
  if (!tx||typeof tx.$queryRaw!=='function')fail('WEB05_RESTRICTED_TX_REQUIRED');
  return async function loadExpected({kind,tenantId,recordId,tx:currentTx}={}){
    if (currentTx!==undefined&&currentTx!==tx) fail('WEB05_TRANSACTION_CONTEXT_CHANGED');
    if(!ID.test(tenantId||'')||!ID.test(recordId||''))fail();
    if(kind==='FEE')fail('WEB05_APPROVED_FEE_BEARER_MISSING');
    if(kind!=='REFUND')fail('WEB05_KIND_UNSUPPORTED');
    // Use only a dedicated, verified runtime principal. Merely receiving a tx
    // object is NOT authorization. SQL ACL/RLS must additionally permit reads.
    const roles=await tx.$queryRaw`SELECT current_user AS role, r.rolsuper AS superuser, r.rolbypassrls AS bypass_rls, r.rolcanlogin AS can_login FROM pg_catalog.pg_roles r WHERE r.rolname=current_user`;
    const role=roles?.[0];
    if(!Array.isArray(roles)||roles.length!==1||role.role!=='storvex_web05_adjustment_ingest'||role.superuser!==false||role.bypass_rls!==false||role.can_login!==false)fail('WEB05_RESTRICTED_ROLE_REQUIRED');
    const rows=await tx.$queryRaw`
      SELECT r."id" AS "refundId", r."tenantId", r."transactionId",
        r."providerRefundId", r."refundReference" AS "providerRefundReference", r.amount,
        r.currency, r.status AS "refundStatus", r."completedAt",
        v.provider, v."providerTransactionId", v.currency AS "transactionCurrency",
        v.amount AS "paymentAmount", i."commissionPolicyId", i."commissionRateBps",
        i."commissionApprovedAt", i."commissionBaseAmount", i."commissionBaseKind",
        p.status AS "policyStatus", p."rateBps" AS "policyRateBps",
        p."approvedAt" AS "policyApprovedAt",p."commissionBase" AS "policyBase"
      FROM public."MarketplaceRefund" r
      JOIN public."MarketplaceVerifiedTransaction" v
        ON v.id=r."transactionId" AND v."tenantId"=r."tenantId"
      JOIN public."MarketplacePaymentIntent" i
        ON i.id=v."intentId" AND i."tenantId"=r."tenantId"
      JOIN public."MarketplaceCommissionPolicy" p
        ON p.id=i."commissionPolicyId" AND p."tenantId"=r."tenantId"
      WHERE r.id=${recordId} AND r."tenantId"=${tenantId}
      LIMIT 2
    `;
    if(!Array.isArray(rows)||rows.length!==1)fail();
    const r=rows[0];
    if(r.refundId!==recordId||r.tenantId!==tenantId||r.provider!=='FLUTTERWAVE'||r.currency!=='RWF'||r.transactionCurrency!=='RWF'||r.refundStatus!=='SUCCEEDED'||!r.completedAt||
       !NUM.test(r.providerRefundId||'')||!NUM.test(r.providerTransactionId||'')||!REF.test(r.providerRefundReference||'')||
       r.policyStatus!=='APPROVED'||![300,500].includes(r.commissionRateBps)||r.commissionRateBps!==r.policyRateBps||
       !r.policyApprovedAt||!r.commissionApprovedAt||new Date(r.policyApprovedAt).getTime()!==new Date(r.commissionApprovedAt).getTime()||
       r.policyBase!=='ITEM_SUBTOTAL'||r.commissionBaseKind!=='ITEM_SUBTOTAL'||!r.commissionPolicyId) fail();
    const amount=money(r.amount),payment=money(r.paymentAmount),base=money(r.commissionBaseAmount);
    if(BigInt(amount)>BigInt(payment)||BigInt(base)>BigInt(payment))fail();
    return Object.freeze({kind:'REFUND',tenantId,recordId,refundId:recordId,transactionId:r.transactionId,
      provider:'FLUTTERWAVE',currency:'RWF',status:'AWAITING_PROVIDER_CHECK',providerTransactionId:r.providerTransactionId,
      providerRefundId:r.providerRefundId,providerRefundReference:r.providerRefundReference,
      amount,policyId:r.commissionPolicyId,commissionRateBps:r.commissionRateBps,policyStatus:'APPROVED'});
  };
}
module.exports=Object.freeze({createWeb05AdjustmentExpectedLoader});
