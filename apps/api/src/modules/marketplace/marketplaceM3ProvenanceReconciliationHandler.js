'use strict';
// TEST-only. This is a NEW owner-confirmed reconciliation, never a historical approval replay.
const {createHmac,randomUUID}=require('node:crypto');
const {PrismaClient}=require('@prisma/client');
const DB='storvex_m3_accept_20261116_154900_11125';
const POLICY='svx_rw_3pct_gizmocean_v2';
const TENANT='27f6b58b-6b89-4aa4-a68e-fa7b21bec8de';
const ROLE='storvex_marketplace_approval_http';
const CONFIRM='RECONCILE_M3_3PCT_PROVENANCE_AND_APPROVE_SELLER_FEES';
function reply(res,status,code){res.set('Cache-Control','no-store');return res.status(status).json({code});}
function makeProvider(env){
 const raw=env.STORVEX_M3_APPROVAL_DATABASE_URL;
 const url=new URL(raw);
 if(!['postgres:','postgresql:'].includes(url.protocol)||url.username!==ROLE||!url.password||
    !['127.0.0.1','localhost'].includes(url.hostname)||url.port!=='55439'||
    decodeURIComponent(url.pathname)!=='/'+DB||url.search||url.hash)
   throw Error('M3_APPROVAL_DATABASE_INVALID');
 return new PrismaClient({datasources:{db:{url:raw}}});
}
function createHandler({env=process.env,providerFactory=makeProvider,now=()=>Date.now()}={}){
 return async(req,res)=>{
   res.set('Cache-Control','no-store');
   if(env.NODE_ENV!=='development'||env.FLUTTERWAVE_LIVE_ENABLED!=='false'||
      env.STORVEX_MARKETPLACE_FLW_SANDBOX!=='true'||
      env.STORVEX_M3_FRESH_PROVENANCE_APPROVAL_ENABLED!=='true'||
      env.STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED==='true')
     return reply(res,503,'M3_PROVENANCE_DISABLED');
   const actor=req.marketplaceCommissionApprovalActor;
   if(!actor||actor.platformUserId!==req.platformUser?.id||req.platformUser?.isActive!==true||
      actor.role!=='PLATFORM_OWNER'||actor.transactionRevalidationRequired!==true||
      actor.approvalAuthorized!==false)
     return reply(res,403,'M3_PROVENANCE_OWNER_REQUIRED');
   const body=req.body;
   if(req.params?.policyId!==POLICY||!body||Array.isArray(body)||typeof body!=='object'||
      Object.keys(body).sort().join(',')!=='confirmation,policyId,tenantId'||
      body.policyId!==POLICY||body.tenantId!==TENANT||body.confirmation!==CONFIRM)
     return reply(res,400,'M3_PROVENANCE_EXPLICIT_CONFIRMATION_REQUIRED');
   const hex=env.STORVEX_COMMISSION_APPROVAL_PROOF_KEY_HEX;
   if(!/^[0-9a-f]{64,}$/i.test(hex||'')||hex.length%2)
     return reply(res,503,'M3_PROVENANCE_SIGNING_KEY_MISSING');
   let provider;
   try{
     provider=providerFactory(env);
     const answer=await provider.$transaction(async(tx)=>{
       const result=await tx.$queryRaw`SELECT current_user::text AS "role",session_user::text AS "sessionRole",current_database()::text AS "db",r.rolsuper AS "superuser",r.rolbypassrls AS "bypass",has_function_privilege(current_user,'public."marketplaceM3ApproveFeeWithReconciliation"(text,text,text,bigint,text)','EXECUTE') AS "permitted" FROM pg_catalog.pg_roles r WHERE r.rolname=current_user`;
       const r=result?.[0];
       if(result.length!==1||r.role!==ROLE||r.sessionRole!==ROLE||r.db!==DB||r.superuser!==false||r.bypass!==false||r.permitted!==true)
          throw Error('M3_APPROVAL_RESTRICTED_ROLE_INVALID');
       const fee='svx_fee_'+randomUUID().replaceAll('-','');
       const nonce=randomUUID();
       const expires=Math.floor(now()/1000)+90;
       const canonical=['STORVEX_M3_FRESH_OWNER_PROVENANCE_V1',actor.platformUserId,TENANT,POLICY,fee,nonce,String(expires)].join('\n');
       const signature=createHmac('sha256',Buffer.from(hex,'hex')).update(canonical).digest('hex');
       const rows=await tx.$queryRaw`SELECT public."marketplaceM3ApproveFeeWithReconciliation"(${fee}::text,${actor.platformUserId}::text,${nonce}::text,${BigInt(expires)}::bigint,${signature}::text) AS "approval"`;
       const a=rows?.[0]?.approval;
       if(rows.length!==1||a?.status!=='APPROVED'||a.feePolicyId!==fee||a.policyId!==POLICY||a.provenance!=='FRESH_OWNER_RECONCILIATION_NOT_HISTORICAL_APPROVAL')
         throw Error('M3_APPROVAL_ACK_INVALID');
       return a;
     },{maxWait:3000,timeout:10000});
     return res.status(200).json(answer);
   }catch(err){
     // Never leak SQL, secrets, user identity or keys to HTTP response.
     if(env.NODE_ENV==='development')console.error('[M3_PROVENANCE_APPROVAL]',String(err?.code||'DENIED').slice(0,32));
     return reply(res,503,'M3_PROVENANCE_APPROVAL_FAILED');
   }finally{if(provider?.$disconnect)try{await provider.$disconnect();}catch{}}
 };
}
module.exports=Object.freeze({createHandler});
