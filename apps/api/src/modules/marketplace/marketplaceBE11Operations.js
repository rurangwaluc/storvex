'use strict';
// BE-11: sanitized operator-facing read model. This module never connects to a provider.
const STATES = Object.freeze(['PENDING','REVIEW','RETRY_DEFERRED','MISMATCH','RESOLVED']);
const COUNTS = Object.freeze(['reservations','manualReviews','deferredRetries','reconciliationMismatches','pendingReconciliations']);
function deny(code='BE11_INVALID_OPERATION'){ const error=new Error(code);error.code=code;throw error; }
function id(s){return typeof s==='string' && /^[A-Za-z0-9_-]{1,100}$/.test(s);}
function safeCount(x){return Number.isSafeInteger(x)&&x>=0&&x<=1000000000;}
function normalizeReport({actor,tenantId,rows}){
 if(!actor || actor.authorized!==true || actor.tenantId!==tenantId || !id(tenantId) || !Array.isArray(rows))deny('BE11_REPORT_DENIED');
 const result={tenantId,financialOperationsEnabled:false,payoutEnabled:false};
 for(const k of COUNTS)result[k]=0;
 for(const row of rows){if(!row||row.tenantId!==tenantId||!COUNTS.includes(row.metric)||!safeCount(row.value))deny('BE11_REPORT_CORRUPTED');result[row.metric]+=row.value;if(!safeCount(result[row.metric]))deny('BE11_REPORT_OVERFLOW');}
 return Object.freeze(result);
}
function redactOperationalEvent({tenantId,code,subjectId,at}){
 if(!id(tenantId)||!id(subjectId)||!/^BE11_[A-Z_]{3,48}$/.test(code)||typeof at!=='string'||!/^\d{4}-\d\d-\d\dT/.test(at))deny('BE11_LOG_DENIED');
 // Do not include inputs such as bank account, API secrets, sourceSnapshot, provider response or personal data.
 return Object.freeze({area:'marketplace_operations',code,subjectId,at,financialOperationsEnabled:false});
}
function classifyAlert({tenantId,status,ageSeconds,attempts}){
 if(!id(tenantId)||!STATES.includes(status)||!safeCount(ageSeconds)||!safeCount(attempts))deny('BE11_ALERT_DENIED');
 if(status==='MISMATCH')return Object.freeze({code:'BE11_RECONCILIATION_MISMATCH',severity:'critical'});
 if(status==='REVIEW'&&ageSeconds>=3600)return Object.freeze({code:'BE11_REVIEW_OVERDUE',severity:'warning'});
 if(status==='RETRY_DEFERRED'&&attempts>=3)return Object.freeze({code:'BE11_RETRY_EXHAUSTED',severity:'warning'});
 return null;
}
function guardOperations(config){
 if(!config||config.financialOperationsEnabled!==false||config.payoutEnabled!==false||config.collectionEnabled!==false||config.postingEnabled!==false||config.providerTransfersEnabled!==false)deny('BE11_FINANCE_MUST_REMAIN_DISABLED');
 return Object.freeze({readOnly:true,financeEnabled:false});
}
module.exports={normalizeReport,redactOperationalEvent,classifyAlert,guardOperations};
