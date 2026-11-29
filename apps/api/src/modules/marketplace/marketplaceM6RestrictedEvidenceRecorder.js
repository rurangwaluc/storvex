"use strict";
/** Runtime-only restricted DB recorder. Requires an independently provisioned, dedicated DB
 * login and installed SQL function. Never installs SQL or grants permissions.
 * ALWAYS reject absent SQL/role rather than write through application credentials.
 */
const { createHash } = require('node:crypto');
const PROVIDER_ID=/^[1-9][0-9]{0,18}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function stop(code){throw Object.assign(new Error(code),{code});}
function createM6RestrictedEvidenceRecorder({db}={}){
 if(!db||typeof db.$transaction!=='function')stop('M6_RESTRICTED_DB_REQUIRED');
 return async function recordEvidence(e){
  if(e?.source!=='FLUTTERWAVE_V3_LIVE_AUTHENTICATED_GET'||
   !UUID.test(e.tenantId||'')||!PROVIDER_ID.test(e.providerTransactionId||'')||
   e.paymentVerifiedByProvider!==true||e.settlementReconciled!==false||
   e.financialReleaseAuthorized!==false||e.payoutAuthorized!==false||e.postingAuthorized!==false||
   !/^[a-f0-9]{64}$/.test(e.evidenceSha256||''))stop('M6_EVIDENCE_REJECTED');
  return db.$transaction(async tx=>{
   await tx.$executeRaw`SET LOCAL ROLE storvex_marketplace_m6_live_evidence_writer`;
   const probe=await tx.$queryRaw`SELECT current_user AS role, r.rolsuper AS superuser,
     r.rolbypassrls AS bypassrls,r.rolcanlogin AS canlogin,
     has_table_privilege(current_user,'public."MarketplaceLedgerEntry"','INSERT,UPDATE,DELETE') AS ledger_write,
     has_table_privilege(current_user,'public."MarketplaceLedgerEvent"','INSERT,UPDATE,DELETE') AS event_write,
     has_function_privilege(current_user,
      'public."marketplaceM6RecordLiveReviewEvidence"(text,text,text,text,text,jsonb)',
      'EXECUTE') AS allowed FROM pg_roles r WHERE r.rolname=current_user`;
   const x=Array.isArray(probe)&&probe.length===1?probe[0]:null;
   if(!x||x.role!=='storvex_marketplace_m6_live_evidence_writer'||x.superuser!==false||
      x.bypassrls!==false||x.canlogin!==false||x.ledger_write!==false||
      x.event_write!==false||x.allowed!==true)stop('M6_RESTRICTED_ROLE_DENIED');
   const result=await tx.$queryRaw`SELECT public."marketplaceM6RecordLiveReviewEvidence"(
    ${e.tenantId},${e.reference},${e.providerTransactionId},${e.evidenceSha256},
    ${e.amount},${JSON.stringify(e)}::jsonb) AS receipt`;
   const receipt=Array.isArray(result)&&result.length===1?result[0].receipt:null;
   if(!receipt||receipt.persisted!==true||!['NEW','DUPLICATE'].includes(receipt.disposition)||
      receipt.financialReleaseAuthorized!==false||receipt.payoutAuthorized!==false)
      stop('M6_PERSISTENCE_NOT_CONFIRMED');
   return Object.freeze({persisted:true,disposition:receipt.disposition,
    financialReleaseAuthorized:false,payoutAuthorized:false});
  },{maxWait:3000,timeout:10000});
 }
}
module.exports=Object.freeze({createM6RestrictedEvidenceRecorder});
