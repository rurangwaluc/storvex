"use strict";
/** Private opt-in composition of the existing webhook and WEB-05 producer.
 * Never trusts the webhook for money, tenant, or payment status.
 * Requires an independently administered restricted SQL reader and two
 * different, least-privileged PostgreSQL logins. Nothing starts on import.
 */
const { createWeb05TrustedTaskProducer } = require('./marketplaceWeb05TrustedTaskProducer');
const { createM3WebhookHostBridge } = require('./marketplaceM3WebhookHostBridge');
const { createWeb05VerificationRuntime } = require('./marketplaceWeb05VerificationRuntime');
const REF = /^[A-Za-z0-9_-]{12,100}$/;
const PROVIDER_ID = /^[1-9][0-9]{0,18}$/;
function stop(code) { throw Object.assign(new Error(code), { code }); }
function permitted(env) {
 return env.NODE_ENV === 'development' &&
  env.STORVEX_MARKETPLACE_FLW_SANDBOX === 'true' &&
  env.STORVEX_M3_SIGNED_WEBHOOK_QUEUE_ENABLED === 'true' &&
  env.STORVEX_M3_PRIVATE_WEBHOOK_HOST_ENABLED === 'true' &&
  env.FLUTTERWAVE_LIVE_ENABLED !== 'true' &&
  env.STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED !== 'true';
}
function safeUrls(env) {
 const recoveryEnabled=env.STORVEX_M3_RECOVERY_ENABLED==='true';
 const raw = [env.DATABASE_URL, env.STORVEX_M3_WEBHOOK_READER_DATABASE_URL,
  env.STORVEX_M3_WEBHOOK_PRODUCER_DATABASE_URL];
 if(recoveryEnabled)raw.push(env.STORVEX_M3_WEB05_WORKER_DATABASE_URL);
 if (raw.some(x => typeof x !== 'string' || !x)) stop('M3_HOST_DATABASE_CONFIGURATION_REQUIRED');
 let urls;
 try { urls = raw.map(x => new URL(x)); } catch { stop('M3_HOST_INVALID_DATABASE_URL'); }
 if (urls.some(x => !['postgres:', 'postgresql:'].includes(x.protocol) ||
    !x.username || !x.password || x.hash || x.search)) stop('M3_HOST_INVALID_DATABASE_URL');
 if (urls.some(x => x.hostname !== urls[0].hostname ||
  (x.port || '5432') !== (urls[0].port || '5432') ||
  x.pathname !== urls[0].pathname)) stop('M3_HOST_DATABASE_SCOPE_MISMATCH');
 if (new Set(urls.map(x => x.username)).size !== urls.length ||
  urls.slice(1).some(x => /^(postgres|root)$/i.test(x.username)))
  stop('M3_HOST_DEDICATED_ROLES_REQUIRED');
 const databaseName=decodeURIComponent(urls[0].pathname).slice(1);
 // Preserve the established local runtime unchanged. Isolated-clone access
 // requires a second exact opt-in and a loopback PostgreSQL connection.
 if (databaseName !== 'storvex_local') {
  if (!/^storvex_m3_accept_[0-9_]+$/.test(databaseName) ||
      env.STORVEX_M3_ISOLATED_ACCEPTANCE_DATABASE !== databaseName ||
      !['localhost','127.0.0.1','::1'].includes(urls[0].hostname) ||
      env.FLUTTERWAVE_LIVE_ENABLED !== 'false')
   stop('M3_HOST_ISOLATED_ACCEPTANCE_SCOPE_REQUIRED');
 } else if (env.STORVEX_M3_ISOLATED_ACCEPTANCE_DATABASE)
  stop('M3_HOST_LOCAL_DATABASE_SCOPE_CONFLICT');
 return { readerUrl: raw[1], producerUrl: raw[2],
  workerUrl:recoveryEnabled?raw[3]:null };
}
function createM3CommittedAttemptReader({ db }) {
 if (!db || typeof db.$transaction !== 'function') stop('M3_READER_DB_REQUIRED');
 return async function loadCommittedAttempt(reference, transactionId) {
  if (!REF.test(reference || '') || !Number.isSafeInteger(transactionId) ||
      transactionId <= 0 || !PROVIDER_ID.test(String(transactionId)))
    stop('M3_READER_INVALID_PROVIDER_IDENTITY');
  return db.$transaction(async tx => {
   await tx.$executeRaw`SET LOCAL ROLE storvex_marketplace_m3_webhook_reader`;
   const proof = await tx.$queryRaw`
     SELECT current_user AS role, r.rolsuper AS superuser,
       r.rolbypassrls AS bypassrls, r.rolcanlogin AS canlogin,
       has_function_privilege(current_user,
        'public."marketplaceM3BindWebhookQueueCandidate"(text,bigint)', 'EXECUTE') AS permitted,
       has_table_privilege(current_user,
        'public."MarketplacePaymentAttempt"', 'UPDATE') AS direct_update
     FROM pg_roles r WHERE r.rolname = current_user`;
   const p = Array.isArray(proof) && proof.length === 1 ? proof[0] : null;
   if (!p || p.role !== 'storvex_marketplace_m3_webhook_reader' ||
     p.superuser !== false || p.bypassrls !== false || p.canlogin !== false ||
     p.permitted !== true || p.direct_update !== false)
     stop('M3_READER_ROLE_UNTRUSTED');
   const rows = await tx.$queryRaw`
    SELECT public."marketplaceM3BindWebhookQueueCandidate"(
      ${reference},${BigInt(transactionId)}) AS candidate`;
   if (!Array.isArray(rows) || rows.length !== 1) stop('M3_READER_RESULT_INVALID');
   const c = rows[0]?.candidate;
   if (!c) return null;
   const keys = ['currency','financialOperationsEnabled','payoutAuthorized','provider','providerTransactionId',
     'recordId','reference','source','status','stockReserved','tenantId','tenantOwned'];
   if (Object.keys(c).sort().join(',') !== keys.sort().join(',') ||
       c.reference !== reference || c.providerTransactionId !== String(transactionId) ||
       c.source !== 'RESTRICTED_POSTGRES_COMMITTED_ATTEMPT' ||
       c.provider !== 'FLUTTERWAVE' || c.currency !== 'RWF' || c.status !== 'PENDING' ||
       c.tenantOwned !== true || c.stockReserved !== true ||
       c.financialOperationsEnabled !== false || c.payoutAuthorized !== false)
     stop('M3_READER_RESULT_UNTRUSTED');
   return Object.freeze({...c});
  }, { maxWait: 3000, timeout: 10000 });
 };
}
function createM3PrivateWebhookHost({env=process.env, readerDb, producerDb}={}) {
 if (!permitted(env)) stop('M3_PRIVATE_WEBHOOK_DISABLED');
 if (!readerDb || !producerDb || readerDb === producerDb)
  stop('M3_PRIVATE_WEBHOOK_DATABASES_REQUIRED');
 const loadCommittedAttempt=createM3CommittedAttemptReader({db:readerDb});
 const producer=createWeb05TrustedTaskProducer({enabled:true,db:producerDb,paymentAttemptMode:true});
 const host=createM3WebhookHostBridge({producer});
 return Object.freeze({host,loadCommittedAttempt});
}
async function bootstrapM3PrivateWebhookHost({env=process.env, Prisma}={}) {
 if (env.STORVEX_M3_PRIVATE_WEBHOOK_HOST_ENABLED !== 'true') return null;
 if (!permitted(env)) stop('M3_PRIVATE_WEBHOOK_DISABLED');
 const {readerUrl,producerUrl,workerUrl}=safeUrls(env);
 if (!Prisma) Prisma=require('@prisma/client').PrismaClient;
 const readerDb=new Prisma({datasources:{db:{url:readerUrl}}});
 const producerDb=new Prisma({datasources:{db:{url:producerUrl}}});
 const workerDb=workerUrl?new Prisma({datasources:{db:{url:workerUrl}}}):null;
 try {
  // Prove each dedicated login is not privileged and is separate from the
  // application connection before exposing callbacks to the HTTP router.
  const verify=async (db, expectedRole) => {
   const rows=await db.$queryRaw`
    SELECT current_user AS role, r.rolsuper AS superuser,
      r.rolbypassrls AS bypassrls, r.rolcreaterole AS createrole,
      r.rolinherit AS inherit
    FROM pg_roles r WHERE r.rolname=current_user`;
   const p=Array.isArray(rows)&&rows.length===1?rows[0]:null;
   if (!p || p.role!==expectedRole || p.superuser!==false || p.bypassrls!==false ||
       p.createrole!==false || p.inherit!==false) stop('M3_HOST_LOGIN_ROLE_UNTRUSTED');
  };
  await verify(readerDb,'storvex_marketplace_m3_webhook_reader_login');
  await verify(producerDb,'storvex_marketplace_m3_webhook_producer_login');
  if(workerDb)await verify(workerDb,'storvex_web05_custody_login');
  const callbacks=createM3PrivateWebhookHost({env,readerDb,producerDb});
  // The route remains unavailable if the installed SQL reader or the exact
  // NOLOGIN queue-producer role cannot actually be used by these logins.
  // A fixed impossible provider ID proves function access without mutating a
  // legitimate attempt. The SQL contract returns NULL when the reference is absent.
  const preflight=await callbacks.loadCommittedAttempt('m3_preflight_reference_000000',1);
  if (preflight !== null) stop('M3_HOST_PREFLIGHT_EXPECTED_NO_ATTEMPT');
  await producerDb.$transaction(async tx => {
    await tx.$executeRaw`SET LOCAL ROLE storvex_web05_queue_producer`;
    const rows=await tx.$queryRaw`
      SELECT current_user AS role, r.rolcanlogin AS canlogin,
        r.rolsuper AS superuser, r.rolbypassrls AS bypassrls,
        has_function_privilege(current_user,
         'public."marketplaceWeb05EnqueueVerification"(text,text,text)', 'EXECUTE') AS permitted,
        has_function_privilege(current_user,
         'public."marketplaceM3EnqueueAttemptVerification"(text,text)', 'EXECUTE') AS m3_permitted,
        has_table_privilege(current_user,
         'public."MarketplaceWeb05VerificationTask"', 'INSERT') AS direct_insert
      FROM pg_roles r WHERE r.rolname=current_user`;
    const p=Array.isArray(rows)&&rows.length===1?rows[0]:null;
    if (!p || p.role!=='storvex_web05_queue_producer' || p.canlogin!==false ||
        p.superuser!==false || p.bypassrls!==false || p.permitted!==true ||
        p.m3_permitted!==true ||
        p.direct_insert!==false) stop('M3_HOST_PRODUCER_ROLE_UNTRUSTED');
  }, {maxWait:3000,timeout:10000});
  let processOnce=null;
  if(workerDb){
   const runtime=createWeb05VerificationRuntime({enabled:true,db:workerDb,
    secretKey:env.STORVEX_MARKETPLACE_FLW_TEST_SECRET,fetchImpl:globalThis.fetch});
   processOnce=()=>runtime.runOnce();
  }
  return Object.freeze({...callbacks,processOnce,close:async()=>{
   await Promise.allSettled([readerDb.$disconnect(),producerDb.$disconnect(),workerDb?.$disconnect()]);
  }});
 } catch(e) {
  await Promise.allSettled([readerDb.$disconnect(),producerDb.$disconnect(),workerDb?.$disconnect()]);
  throw e;
 }
}
module.exports=Object.freeze({createM3CommittedAttemptReader,createM3PrivateWebhookHost,
 bootstrapM3PrivateWebhookHost});
