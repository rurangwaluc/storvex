'use strict';
/**
 * Explicit, TEST-only CLI. Requires isolated-clone URLs/roles and the existing
 * private webhook host to bind and enqueue; does not post money or pay anyone.
 * Invocation: node --env-file=.env scripts/run-marketplace-m3-missed-webhook-recovery.js
 */
const {createM3MissedWebhookRecovery}=require('../src/modules/marketplace/marketplaceM3MissedWebhookRecovery');
const {bootstrapM3PrivateWebhookHost}=require('../src/modules/marketplace/marketplaceM3PrivateWebhookHost');
const {Pool}=require('pg');
const DBNAME='storvex_m3_accept_20261116_154900_11125';
const REF='svx_test_8af7aa556b6f230447d580a5b08f13c3fbe7645c706e56d2cf7629fa';
const TX='10621165';
const SQL=`SELECT
 a.id AS "attemptId", a."tenantId" AS "tenantId",
 a."checkoutReference" AS reference, a.provider,
 a.currency, a.status AS "attemptStatus",
 a."providerTransactionId" AS "existingProviderTransactionId",
 a.amount::text AS amount,
 i."countryCode" AS "countryCode", i.status AS "intentStatus",
 i."commissionRateBps" AS "commissionRateBps",
 i."commissionBaseKind" AS "commissionBaseKind",
 gate."orderStatus" AS "orderStatus",
 (i."commissionApprovedAt" IS NOT NULL AND i."commissionPolicyId" IS NOT NULL
   AND i."commissionBaseAmount" IS NOT NULL AND i."commissionBaseAmount" >= 0
   AND i."commissionBaseAmount" <= i.amount AND i.amount = a.amount
   AND EXISTS (SELECT 1 FROM public."MarketplaceWeb05SellerFeePolicy" fp
     WHERE fp."tenantId"=i."tenantId" AND fp."commissionPolicyId"=i."commissionPolicyId"
       AND fp.provider='FLUTTERWAVE' AND fp."countryCode"='RW'
       AND fp.currency='RWF' AND fp."feeBearer"='SELLER'
       AND fp."feeMeasurement"='VERIFIED_PROVIDER_ACTUAL'
       AND fp."commissionRateBps"=300 AND fp."approvalStatus"='APPROVED'
       AND fp."approvedAt" IS NOT NULL AND fp."approvedByPlatformUserId" IS NOT NULL
  )) AS "policyApproved",
 gate."stockReserved" AS "stockReserved"
 FROM public."MarketplacePaymentAttempt" a
 JOIN public."MarketplacePaymentIntent" i
   ON i.id=a."intentId" AND i."tenantId"=a."tenantId"
 CROSS JOIN LATERAL public."marketplaceM3RecoveryOrderGate"(a."tenantId", i."requestId") gate
 WHERE a."checkoutReference"=$1 AND a.provider='FLUTTERWAVE'
   AND a.currency='RWF' AND a.status='PENDING'
   AND i.status='PROCESSING' AND i.currency='RWF' AND i."countryCode"='RW'
   AND gate."orderStatus"='CONFIRMED'`;
function stop(message){throw new Error(message);}
function scoped(urlString, expectedUser) {
 const url=new URL(urlString||'');
 if (!['postgres:','postgresql:'].includes(url.protocol) ||
     url.username!==expectedUser || !url.password || url.search || url.hash ||
     !['localhost','127.0.0.1','::1'].includes(url.hostname) ||
     decodeURIComponent(url.pathname).slice(1)!==DBNAME || url.port!=='55439')
    stop('M3_RECOVERY_DATABASE_SCOPE_DENIED');
 return url;
}
async function main(env=process.env){
 if (env.NODE_ENV!=='development' || env.STORVEX_MARKETPLACE_FLW_SANDBOX!=='true' ||
     env.FLUTTERWAVE_LIVE_ENABLED!=='false' ||
     env.STORVEX_M3_MISSED_WEBHOOK_RECOVERY_ENABLED!=='true' ||
     env.STORVEX_M3_ISOLATED_ACCEPTANCE_DATABASE!==DBNAME ||
     env.STORVEX_M3_PRIVATE_WEBHOOK_HOST_ENABLED!=='true' ||
     env.STORVEX_M3_SIGNED_WEBHOOK_QUEUE_ENABLED!=='true' ||
     env.STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED==='true' ||
     env.STORVEX_M3_FINANCIAL_RECOVERY_ENABLED==='true')
   stop('M3_RECOVERY_ACCEPTANCE_DISABLED');
 const read=scoped(env.STORVEX_M3_FINANCIAL_DATABASE_URL,'storvex_marketplace_financial_executor');
 const reader=scoped(env.STORVEX_M3_WEBHOOK_READER_DATABASE_URL,'storvex_marketplace_m3_webhook_reader_login');
 const producer=scoped(env.STORVEX_M3_WEBHOOK_PRODUCER_DATABASE_URL,'storvex_marketplace_m3_webhook_producer_login');
 // The private host also checks the application DB URL and all LOGIN identities.
 const app=new URL(env.DATABASE_URL||'');
 if(!['postgres:','postgresql:'].includes(app.protocol) ||
    !app.username || !app.password || app.search || app.hash ||
    !['localhost','127.0.0.1','::1'].includes(app.hostname) ||
    decodeURIComponent(app.pathname).slice(1)!==DBNAME || app.port!=='55439' ||
    [reader.username,producer.username,read.username].includes(app.username))
   stop('M3_RECOVERY_APP_DATABASE_SCOPE_DENIED');
 if([reader,producer,read].some(u=>u.hostname!==app.hostname || u.port!==app.port))
   stop('M3_RECOVERY_CONNECTION_SCOPE_MISMATCH');
 const pool=new Pool({connectionString:read.toString(),max:1,
   connectionTimeoutMillis:5000,idleTimeoutMillis:5000});
 let host;
 try {
   const loadCommitted=async reference=>{
     const client=await pool.connect();
     try {
       await client.query('BEGIN READ ONLY');
       const role=await client.query(`SELECT current_user AS name, rolsuper, rolbypassrls,
         rolinherit FROM pg_roles WHERE rolname=current_user`);
       const r=role.rows[0];
       if(role.rows.length!==1 || r.name!=='storvex_marketplace_financial_executor' ||
          r.rolsuper!==false || r.rolbypassrls!==false || r.rolinherit!==false)
         stop('M3_RECOVERY_READ_ROLE_DENIED');
       const rows=await client.query(SQL,[reference]);
       if(rows.rowCount!==1)stop('M3_RECOVERY_COMMITTED_ATTEMPT_NOT_FOUND');
       await client.query('COMMIT');
       return rows.rows[0];
     }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}
     finally{client.release();}
   };
   host=await bootstrapM3PrivateWebhookHost({env});
   if(!host || typeof host.loadCommittedAttempt!=='function' ||
      typeof host.host?.enqueue!=='function')stop('M3_RECOVERY_HOST_NOT_READY');
   const recovery=createM3MissedWebhookRecovery({env,loadCommitted,
      bindCommitted:host.loadCommittedAttempt,
      enqueue:record=>host.host.enqueue(record)});
   const outcome=await recovery.recover({reference:REF,transactionId:TX});
   console.log('PASS: authenticated Flutterwave TEST recovery queued');
   console.log(JSON.stringify(outcome,null,2));
 }finally{
   await Promise.allSettled([pool.end(),host?.close?.()]);
 }
}
if(require.main===module) main().catch(e=>{console.error('STOP:',e.code||e.message);process.exitCode=1;});
module.exports=Object.freeze({main,SQL});
