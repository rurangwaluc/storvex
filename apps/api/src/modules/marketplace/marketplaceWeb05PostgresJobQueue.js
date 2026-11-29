'use strict';
/* STORVEX WEB-05: restricted DB-backed queue adapter. No automatic execution. */
const ID=/^[A-Za-z0-9_-]{1,100}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TOKEN=/^[a-f0-9]{32}$/;
function stop(code){throw Object.assign(new Error(code),{code});}
function exact(obj,keys){return obj && typeof obj==='object' && !Array.isArray(obj) && Object.keys(obj).sort().join(',')===keys.slice().sort().join(',');}
function createWeb05PostgresJobQueue({enabled=false,db}={}){
 function ready(){if(enabled!==true)stop('WEB05_QUEUE_DISABLED');if(typeof db?.$queryRaw!=='function')stop('WEB05_QUEUE_DB_REQUIRED');}
 async function one(query){const rows=await query();if(!Array.isArray(rows)||rows.length!==1)stop('WEB05_QUEUE_INVALID_SQL_RESULT');return rows[0];}
 return Object.freeze({
  async nextJob(){ready();const r=await one(()=>db.$queryRaw`SELECT public."marketplaceWeb05LeaseVerification"() AS job`);
   if(r?.job===null)return null;
   if(!exact(r?.job,['jobId','kind','tenantId','recordId','leaseToken'])||!UUID.test(r.job.jobId)||!['PAYMENT','TRANSFER'].includes(r.job.kind)||!ID.test(r.job.tenantId)||!ID.test(r.job.recordId)||!TOKEN.test(r.job.leaseToken))stop('WEB05_QUEUE_INVALID_CLAIM');
   return Object.freeze({...r.job});
  },
  async acknowledge({jobId,leaseToken}={}){ready();if(!UUID.test(jobId||'')||!TOKEN.test(leaseToken||''))stop('WEB05_QUEUE_INVALID_ACK');
   const r=await one(()=>db.$queryRaw`SELECT public."marketplaceWeb05CompleteVerification"(${jobId},${leaseToken}) AS ok`);
   return r?.ok===true;
  },
  async acknowledgeFinancialAttempt({jobId,leaseToken}={}){ready();if(!UUID.test(jobId||'')||!TOKEN.test(leaseToken||''))stop('WEB05_QUEUE_INVALID_ACK');
   const r=await one(()=>db.$queryRaw`SELECT public."marketplaceM3CompleteAttemptVerification"(${jobId},${leaseToken}) AS ok`);
   return r?.ok===true;
  },
  async retry({jobId,leaseToken}={}){ready();if(!UUID.test(jobId||'')||!TOKEN.test(leaseToken||''))stop('WEB05_QUEUE_INVALID_RETRY');
   const r=await one(()=>db.$queryRaw`SELECT public."marketplaceWeb05RetryVerification"(${jobId},${leaseToken}) AS ok`);
   return r?.ok===true;
  }
 });
}
module.exports=Object.freeze({createWeb05PostgresJobQueue});
