"use strict";
const {createHmac,randomUUID}=require('node:crypto');
const TENANT='27f6b58b-6b89-4aa4-a68e-fa7b21bec8de';
const POLICY='svx_rw_3pct_gizmocean_v2';
const ROLE='storvex_marketplace_approval_http';
function reply(res,status,code){res.set('Cache-Control','no-store');return res.status(status).json({code});}
function createSellerFee3PctApprovalHandler({makeProvider,now=()=>Date.now()}={}){
 return async function sellerFeeApprove(req,res){
  res.set('Cache-Control','no-store');
  if(process.env.STORVEX_3PCT_SELLER_FEE_APPROVAL_HTTP_ENABLED!=='true'||typeof makeProvider!=='function') return reply(res,503,'SELLER_FEE_APPROVAL_DISABLED');
  const actor=req.marketplaceCommissionApprovalActor;
  if(!actor||actor.platformUserId!==req.platformUser?.id||req.platformUser?.isActive!==true||actor.role!=='PLATFORM_OWNER'||actor.transactionRevalidationRequired!==true||actor.approvalAuthorized!==false) return reply(res,403,'SELLER_FEE_OWNER_REQUIRED');
  const reconcile=
   process.env.STORVEX_M6_FRESH_PROVENANCE_APPROVAL_ENABLED==='true';

  if(reconcile && (
   process.env.NODE_ENV!=='development' ||
   process.env.STORVEX_M6_SELLER_FEE_APPROVAL_TEST_ENABLED!=='true' ||
   process.env.STORVEX_MARKETPLACE_FLW_SANDBOX!=='true' ||
   process.env.FLUTTERWAVE_LIVE_ENABLED!=='false' ||
   process.env.STORVEX_MARKETPLACE_FLW_LIVE_ENABLED!=='false' ||
   process.env.STORVEX_M6_LIVE_PILOT_ENABLED!=='false' ||
   process.env.STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED!=='false' ||
   process.env.STORVEX_PRIVATE_FINALIZER_ENABLED!=='false'
  )) return reply(res,503,'M6_RECONCILIATION_DISABLED');

  const confirmation=reconcile
   ?'RECONCILE_M6_3PCT_PROVENANCE_AND_APPROVE_SELLER_FEES'
   :'APPROVE_3PCT_VERIFIED_SELLER_FEES';

  const body=req.body;
  if(req.params?.policyId!==POLICY||!body||Array.isArray(body)||typeof body!=='object'||Object.keys(body).sort().join(',')!=='confirmation,policyId,tenantId'||body.tenantId!==TENANT||body.policyId!==POLICY||body.confirmation!==confirmation) return reply(res,400,'SELLER_FEE_EXPLICIT_CONFIRMATION_REQUIRED');
  const keyHex=process.env.STORVEX_COMMISSION_APPROVAL_PROOF_KEY_HEX;
  if(!/^[a-f0-9]{64,}$/i.test(keyHex||'')||keyHex.length%2) return reply(res,503,'SELLER_FEE_SIGNING_KEY_MISSING');
  const key=Buffer.from(keyHex,'hex'); if(key.length<32) return reply(res,503,'SELLER_FEE_SIGNING_KEY_MISSING');
  let provider;
  try{
   provider=await makeProvider();
   const result=await provider.$transaction(async tx=>{
    const roles=await tx.$queryRaw`SELECT current_user::text AS "dbRole", session_user::text AS "sessionRole",current_database()::text AS "databaseName",r.rolsuper AS "superuser",r.rolbypassrls AS "bypassRls",has_function_privilege(current_user,'public."marketplaceWeb05ApproveSellerFee3PctWithProof"(text,text,text,text,text,bigint,text)','EXECUTE') AS "canExecute" FROM pg_catalog.pg_roles r WHERE r.rolname=current_user`;
    const r=roles[0];if(roles.length!==1||r.dbRole!==ROLE||r.sessionRole!==ROLE||(
 r.databaseName!=='storvex_local' &&
 !(
  r.databaseName==='storvex_m6_genuine_test_20261125_273de3' &&
  process.env.NODE_ENV==='development' &&
  process.env.STORVEX_M6_SELLER_FEE_APPROVAL_TEST_ENABLED==='true' &&
  process.env.STORVEX_MARKETPLACE_FLW_SANDBOX==='true' &&
  process.env.FLUTTERWAVE_LIVE_ENABLED==='false' &&
  process.env.STORVEX_MARKETPLACE_FLW_LIVE_ENABLED==='false' &&
  process.env.STORVEX_M6_LIVE_PILOT_ENABLED==='false'
 )
)||r.superuser!==false||r.bypassRls!==false||r.canExecute!==true)throw Error('RESTRICTED_ROLE_INVALID');
    if(reconcile && (
     r.databaseName!=='storvex_m6_genuine_test_20261125_273de3'
    )) throw Error('M6_RECONCILIATION_DATABASE_DENIED');

    if(reconcile){
     const allowed=await tx.$queryRaw`SELECT has_function_privilege(
      current_user,
      'public."marketplaceM6ApproveFeeWithReconciliation"(text,text,text,bigint,text)',
      'EXECUTE'
     ) AS permitted`;

     if(allowed.length!==1 || allowed[0].permitted!==true)
      throw Error('M6_RECONCILIATION_PERMISSION_DENIED');
    }

    const expires=Math.floor(now()/1000)+90;
    const feeId='svx_fee_'+randomUUID().replaceAll('-','');
    const nonce=randomUUID();
    const canonical=[reconcile
      ?'STORVEX_M6_FRESH_OWNER_PROVENANCE_V1'
      :'STORVEX_WEB05_SELLER_FEE_3PCT_V1',actor.platformUserId,TENANT,POLICY,feeId,nonce,String(expires)].join('\n');
    const sig=createHmac('sha256',key).update(canonical,'utf8').digest('hex');
    // STORVEX_FEE_PROOF_FORMAT_DIAGNOSTIC — temporary local diagnostic
    if (process.env.NODE_ENV !== 'production') {
      const uuidFormat = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
      console.error('[WEB05_FEE_PROOF_FORMAT]', {
        feeIdValid: /^svx_fee_[0-9a-f]{32}$/.test(feeId),
        tenantValid: uuidFormat.test(TENANT),
        commissionValid: POLICY === 'svx_rw_3pct_gizmocean_v2',
        actorValid: /^[A-Za-z0-9_-]{1,128}$/.test(actor.platformUserId),
        nonceValid: uuidFormat.test(nonce),
        signatureValid: /^[0-9a-f]{64}$/.test(sig),
        expiryValid: Number.isSafeInteger(expires) &&
          expires > Math.floor(Date.now() / 1000) &&
          expires <= Math.floor(Date.now() / 1000) + 120
      });
    }
    if(reconcile){
     const rows=await tx.$queryRaw`
      SELECT public."marketplaceM6ApproveFeeWithReconciliation"(
       ${feeId}::text,
       ${actor.platformUserId}::text,
       ${nonce}::text,
       ${BigInt(expires)}::bigint,
       ${sig}::text
      ) AS approval`;

     const a=rows[0]?.approval;

     if(rows.length!==1 ||
        a?.status!=='APPROVED' ||
        a.feePolicyId!==feeId ||
        a.tenantId!==TENANT ||
        a.policyId!==POLICY ||
        a.commissionPolicyId!==POLICY ||
        a.provenance!==
         'FRESH_OWNER_RECONCILIATION_NOT_HISTORICAL_APPROVAL'
     ) throw Error('M6_RECONCILIATION_ACK_INVALID');

     return feeId;
    }

    const rows=await tx.$queryRaw`SELECT public."marketplaceWeb05ApproveSellerFee3PctWithProof"(${feeId}::text,${TENANT}::text,${POLICY}::text,${actor.platformUserId}::text,${nonce}::text,${BigInt(expires)}::bigint,${sig}::text) AS "feePolicyId"`;
    if(rows.length!==1||rows[0].feePolicyId!==feeId)throw Error('FEE_APPROVAL_RESULT_INVALID');
    return feeId;
   },{maxWait:3000,timeout:10000});
   return res.status(200).json({feePolicyId:result,tenantId:TENANT,commissionPolicyId:POLICY,status:'APPROVED',
     ...(reconcile?{
      provenance:'FRESH_OWNER_RECONCILIATION_NOT_HISTORICAL_APPROVAL'
     }:{})});
  }catch(error){
    const dbCode = error?.meta?.code || error?.code || 'UNKNOWN';
    const dbMessage = String(error?.meta?.message || error?.message || '');
    const known = [
      'permission denied',
      'row-level security',
      'violates',
      'does not exist',
      'not found',
      'M6_RECONCILIATION_',
      'M6_APPROVAL_',
      'Invalid URL',
      'WEB05_',
      'RESTRICTED_ROLE_INVALID',
      'FEE_APPROVAL_RESULT_INVALID'
    ];
    const classification = known.find(x =>
      dbMessage.includes(x)
    ) || 'UNCLASSIFIED';

    console.error('[WEB05_SELLER_FEE_APPROVAL_DIAGNOSTIC]', {
      code: String(dbCode).slice(0, 32),
      classification,
      reason: (dbMessage.match(/(?:WEB05_|M6_RECONCILIATION_|M6_APPROVAL_)[A-Z0-9_]+/) || [])[0] || 'UNKNOWN',
      prismaCode: String(error?.code || '').slice(0, 32)
    });

    return reply(res,503,'SELLER_FEE_APPROVAL_FAILED');
  }
  finally{if(provider?.$disconnect){try{await provider.$disconnect();}catch{}}}
 };
}
module.exports=Object.freeze({createSellerFee3PctApprovalHandler});
