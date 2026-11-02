"use strict";
const { randomUUID } = require("node:crypto");
const { parsePolicyDraft } = require("./marketplaceCommissionPolicyApiContract");
function deny() {const e=new Error("MARKETPLACE_COMMISSION_DRAFT_PERSISTENCE_DENIED");e.code=e.message;throw e;}
/** Requires dedicated protected PostgreSQL provider. Never use application Prisma. */
async function createCommissionPolicyDraft({transactionProvider,actor,input}={}) {
 const validated=parsePolicyDraft(input,actor);
 if(actor?.approvalAuthorized!==false || transactionProvider?.protectedCommissionDraftRole!==true ||
    typeof transactionProvider?.$transaction!=="function") deny();
 const policyId=randomUUID();
 return transactionProvider.$transaction(async tx=>{
  if(typeof tx?.$queryRaw!=="function" || tx?.protectedCommissionDraftRole!==true) deny();
  let rows;
  try { rows=await tx.$queryRaw`SELECT * FROM public."marketplaceCreateCommissionPolicyDraft"(
    ${actor.platformUserId}::text, ${validated.tenantId}::text,
    ${validated.rateBps}::integer, ${policyId}::text)`; }
  catch { deny(); }
  if(!Array.isArray(rows)||rows.length!==1 || rows[0]?.id!==policyId ||
    rows[0]?.tenantId!==validated.tenantId || rows[0]?.status!=="DRAFT" ||
    !Number.isSafeInteger(rows[0]?.version)||rows[0].version<1 ||
    rows[0]?.countryCode!=="RW" ||rows[0]?.currency!=="RWF" ||
    rows[0]?.commissionBase!=="ITEM_SUBTOTAL" ||rows[0]?.rateBps!==validated.rateBps) deny();
  return Object.freeze({...rows[0],approvalAuthorized:false,financialOperationsEnabled:false});
 },{maxWait:3000,timeout:10000});
}
module.exports=Object.freeze({createCommissionPolicyDraft});
