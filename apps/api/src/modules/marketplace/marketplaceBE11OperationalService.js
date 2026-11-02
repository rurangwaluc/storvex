'use strict';
// Unmounted adapter: trust an authorization service, never request JSON or a browser-supplied flag.
const {normalizeReport, classifyAlert, redactOperationalEvent, guardOperations}=require('./marketplaceBE11Operations');
function deny(){const e=new Error('BE11_AUTHORIZATION_REQUIRED');e.code='BE11_AUTHORIZATION_REQUIRED';throw e;}
function id(v){return typeof v==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(v);}
function auth(a,tenant){if(!a||a.provenance!=='server-verified'||a.role!=='PLATFORM_OWNER'&&a.role!=='TENANT_OWNER'||a.tenantId!==tenant||!id(tenant)||!id(a.actorReference))deny();}
async function report({trustedAuthorization,tenantId,query,config,log}){
 auth(trustedAuthorization,tenantId);guardOperations(config);
 if(typeof query!=='function')deny();
 const rows=await query('SELECT * FROM public."marketplaceBE11ReadOperationalCounts"($1)',[tenantId]);
 if(!Array.isArray(rows)||rows.length!==1)deny();
 const x=rows[0];const map={reservations:'reservations',manual_reviews:'manualReviews',deferred_retries:'deferredRetries',reconciliation_mismatches:'reconciliationMismatches',pending_reconciliations:'pendingReconciliations'};
 const values=[];
 for(const [key,metric] of Object.entries(map)){const raw=x[key];if(!/^\d+$/.test(String(raw))||BigInt(raw)>1000000000n)deny();values.push({tenantId,metric,value:Number(raw)});}
 for(const k of ['review_jobs','claimed_reviews']){if(!/^\d+$/.test(String(x[k]))||BigInt(x[k])>1000000000n)deny();}
 const normalized=normalizeReport({actor:{authorized:true,tenantId},tenantId,rows:values});
 if(typeof log==='function')log(redactOperationalEvent({tenantId,code:'BE11_REPORT_READ',subjectId:'report',at:new Date().toISOString()}));
 return Object.freeze({...normalized,reviewJobs:String(x.review_jobs),claimedReviews:String(x.claimed_reviews)});
}
async function claimReview({trustedAuthorization,tenantId,jobId,claimId,reference,query,config}){
 auth(trustedAuthorization,tenantId);guardOperations(config);
 if(!id(jobId)||!id(claimId)||!id(reference)||typeof query!=='function')deny();
 // Requires separately approved restricted DB role. No app runtime / HTTP route is mounted.
 const rows=await query('SELECT * FROM public."marketplaceBE11ClaimReview"($1,$2,$3,$4,$5)',[tenantId,jobId,claimId,reference,trustedAuthorization.actorReference]);
 if(!Array.isArray(rows)||rows.length!==1||!['NEW','DUPLICATE'].includes(rows[0].disposition))deny();
 return Object.freeze({disposition:rows[0].disposition,claimId:rows[0].claim_id,attempt:rows[0].attempt,financialExecutionAuthorized:false});
}
module.exports={report,claimReview,classifyAlert};
