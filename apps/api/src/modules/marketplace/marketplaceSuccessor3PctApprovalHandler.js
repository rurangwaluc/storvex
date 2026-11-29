"use strict";
// Dedicated, opt-in owner-only 3% successor approval. No money movement.
const {createHmac,randomUUID}=require("node:crypto");
const POLICY="svx_rw_3pct_gizmocean_v2";
const TENANT="27f6b58b-6b89-4aa4-a68e-fa7b21bec8de";
const ROLE="storvex_marketplace_approval_http";
function deny(res,status,code){res.set("Cache-Control","no-store");return res.status(status).json({code});}
function createSuccessor3PctApprovalHandler({makeProvider,now=()=>Date.now()}={}){
 return async function approve(req,res){
  res.set("Cache-Control","no-store");
  if(process.env.STORVEX_3PCT_APPROVAL_HTTP_ENABLED!=="true"||typeof makeProvider!=="function")return deny(res,503,"SUCCESSOR_3PCT_APPROVAL_DISABLED");
  const actor=req.marketplaceCommissionApprovalActor;
  if(!actor||actor.platformUserId!==req.platformUser?.id||req.platformUser?.isActive!==true||actor.role!=="PLATFORM_OWNER"||actor.transactionRevalidationRequired!==true||actor.approvalAuthorized!==false) return deny(res,403,"SUCCESSOR_3PCT_OWNER_REQUIRED");
  const body=req.body;
  if(req.params?.policyId!==POLICY||!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).sort().join(",")!=="confirmation,policyId,tenantId"||body.policyId!==POLICY||body.tenantId!==TENANT||body.confirmation!=="APPROVE_3_PERCENT_VERSION_2")return deny(res,400,"SUCCESSOR_3PCT_CONFIRMATION_REQUIRED");
  const hex=process.env.STORVEX_COMMISSION_APPROVAL_PROOF_KEY_HEX;
  if(!/^[0-9a-f]{64,}$/i.test(hex||"")||hex.length%2) return deny(res,503,"SUCCESSOR_3PCT_SIGNING_KEY_MISSING");
  const key=Buffer.from(hex,"hex");
  let provider;
  try{
   provider=await makeProvider();
   const result=await provider.$transaction(async tx=>{
    const roles=await tx.$queryRaw`SELECT current_user::text AS "dbRole",session_user::text AS "sessionRole",current_database()::text AS "databaseName",r.rolsuper AS "superuser",r.rolbypassrls AS "bypassRls",has_function_privilege(current_user,'public."marketplaceWeb05ApproveSuccessor3PctWithProof"(text,text,text,text,bigint,text)','EXECUTE') AS "canExecute" FROM pg_catalog.pg_roles r WHERE r.rolname=current_user`;
    const r=roles[0];
    if(roles.length!==1||r.dbRole!==ROLE||r.sessionRole!==ROLE||r.databaseName!=="storvex_local"||r.superuser!==false||r.bypassRls!==false||r.canExecute!==true)throw Error("RESTRICTED_ROLE_INVALID");
    const expiry=Math.floor(now()/1000)+90;
    const nonce=randomUUID();
    const payload=["STORVEX_WEB05_3PCT_APPROVAL_V1",actor.platformUserId,TENANT,POLICY,nonce,String(expiry)].join("\n");
    const sig=createHmac("sha256",key).update(payload,"utf8").digest("hex");
    const rows=await tx.$queryRaw`SELECT public."marketplaceWeb05ApproveSuccessor3PctWithProof"(${POLICY}::text,${TENANT}::text,${actor.platformUserId}::text,${nonce}::text,${BigInt(expiry)}::bigint,${sig}::text) AS "policyId"`;
    if(rows.length!==1||rows[0].policyId!==POLICY)throw Error("APPROVAL_RESULT_INVALID");
    return rows[0].policyId;
   },{maxWait:3000,timeout:10000});
   return res.status(200).json({status:"APPROVED",policyId:result,tenantId:TENANT,rateBps:300,version:2});
  }catch(error){
   // Do not leak proof, SQL or account data to browsers/logs.
   const reason=(String(error?.meta?.message||error?.message||"").match(/WEB05_3PCT_[A-Z0-9_]+/)||[])[0]||"RESTRICTED_OPERATION_FAILED";
   if(process.env.NODE_ENV!=="production")console.error("[3PCT_APPROVAL]",reason);
   return deny(res,503,"SUCCESSOR_3PCT_APPROVAL_FAILED");
  }finally{if(provider?.$disconnect){try{await provider.$disconnect();}catch{}}}
 };
}
module.exports=Object.freeze({createSuccessor3PctApprovalHandler});
