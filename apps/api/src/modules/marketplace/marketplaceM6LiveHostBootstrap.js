'use strict';
/** Server-only wiring for the already mounted M6 live-pilot webhook bridge.
 * No default activation. Requires two independently provisioned, least-privileged
 * PostgreSQL login roles and the approved restricted custody function.
 * NEVER substitutes synthetic M6 review reservations for real payment custody.
 */
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REF=/^[A-Za-z0-9_-]{12,100}$/;
function stop(code){throw Object.assign(new Error(code),{code});}
const READER_LOGIN='storvex_marketplace_m6_live_reader_login';
const RECORDER_LOGIN='storvex_marketplace_m6_live_recorder_login';
const READER_ROLE='storvex_marketplace_m6_live_custody_reader';
const RECORDER_ROLE='storvex_marketplace_m6_live_evidence_writer';
const FN='public."marketplaceM6LoadCommittedLiveReservation"(text)';
function scopedUrls(env){
 const a=env.STORVEX_M6_LIVE_READER_DATABASE_URL;
 const b=env.STORVEX_M6_LIVE_RECORDER_DATABASE_URL;
 let r,w;
 try{r=new URL(a);w=new URL(b);}catch{stop('M6_LIVE_DB_CONFIG_REQUIRED');}
 for(const u of [r,w]){
  if(!['postgres:','postgresql:'].includes(u.protocol)||!u.username||!u.password||
    u.hash||u.username.toLowerCase()==='postgres'||u.hostname===''||!u.pathname||u.pathname==='/')
   stop('M6_LIVE_DB_CONFIG_DENIED');
 }
 if(r.username!==READER_LOGIN||w.username!==RECORDER_LOGIN||r.username===w.username||
   r.hostname!==w.hostname||(r.port||'5432')!==(w.port||'5432')||
   r.pathname!==w.pathname)stop('M6_LIVE_DB_SCOPE_DENIED');
 // The application DB URL may be from a different database/host: never reuse it.
 if(a===env.DATABASE_URL||b===env.DATABASE_URL||a===b)stop('M6_LIVE_SHARED_DB_DENIED');
 return {readerUrl:a,recorderUrl:b};
}
function allowed(env){
 return env.NODE_ENV==='production'&&env.STORVEX_M6_LIVE_PILOT_ENABLED==='true'&&
 env.STORVEX_M6_LIVE_HOST_BOOTSTRAP_ENABLED==='true'&&
 env.FLUTTERWAVE_LIVE_ENABLED==='true'&&env.STORVEX_MARKETPLACE_FLW_SANDBOX!=='true'&&
 env.STORVEX_M6_LIVE_HTTP_WEBHOOK_READY==='true'&&UUID.test(env.STORVEX_M6_LIVE_PILOT_TENANT_ID||'')&&
 /^FLWSECK-(?!TEST-)[A-Za-z0-9_-]{8,}$/.test(env.STORVEX_MARKETPLACE_FLW_LIVE_SECRET||'')&&
 typeof env.STORVEX_MARKETPLACE_FLW_LIVE_WEBHOOK_HASH==='string'&&
 env.STORVEX_MARKETPLACE_FLW_LIVE_WEBHOOK_HASH.length>=24;
}
async function proveLogin(db,expected){
 const rows=await db.$queryRaw`SELECT current_user AS role,rolsuper AS superuser,
  rolbypassrls AS bypassrls,rolcreaterole AS createrole,rolinherit AS inherit
  FROM pg_catalog.pg_roles WHERE rolname=current_user`;
 const p=Array.isArray(rows)&&rows.length===1?rows[0]:null;
 if(!p||p.role!==expected||p.superuser!==false||p.bypassrls!==false||
    p.createrole!==false||p.inherit!==false)stop('M6_LIVE_LOGIN_UNTRUSTED');
}
function createRestrictedLoadCommitted(db,env){
 return async function loadCommitted(reference){
  if(!REF.test(reference||''))stop('M6_LIVE_REFERENCE_DENIED');
  return db.$transaction(async tx=>{
   await tx.$executeRaw`SET LOCAL ROLE storvex_marketplace_m6_live_custody_reader`;
   const proof=await tx.$queryRaw`SELECT current_user AS role,rolsuper AS superuser,
    rolbypassrls AS bypassrls,rolcanlogin AS canlogin,
    has_function_privilege(current_user,
     'public."marketplaceM6LoadCommittedLiveReservation"(text)','EXECUTE') AS can_read,
    has_table_privilege(current_user,'public."MarketplaceLedgerEntry"','INSERT,UPDATE,DELETE') AS ledger_write
    FROM pg_catalog.pg_roles WHERE rolname=current_user`;
   const p=proof?.length===1?proof[0]:null;
   if(!p||p.role!==READER_ROLE||p.superuser!==false||p.bypassrls!==false||
      p.canlogin!==false||p.can_read!==true||p.ledger_write!==false)stop('M6_LIVE_READER_ROLE_UNTRUSTED');
   const rows=await tx.$queryRaw`SELECT public."marketplaceM6LoadCommittedLiveReservation"(${reference}) AS reservation`;
   if(rows?.length!==1)stop('M6_LIVE_RESERVATION_RESULT_INVALID');
   const value=rows[0].reservation;
   if(value===null)return null;
   if(!value||typeof value!=='object'||Array.isArray(value)||
      value.source!=='RESTRICTED_POSTGRES_COMMITTED_CUSTODY'||
      value.tenantId!==env.STORVEX_M6_LIVE_PILOT_TENANT_ID||
      value.reference!==reference||value.provider!=='FLUTTERWAVE'||
      value.currency!=='RWF'||value.countryCode!=='RW'||
      value.policyApproved!==true||value.commissionRateBps!==300||
      value.commissionBaseKind!=='ITEM_SUBTOTAL'||
      value.sellerBearsProviderFee!==true||value.stockReserved!==true||
      value.idempotencyReserved!==true||value.payoutAuthorized!==false||
      value.financialReleaseAuthorized!==false)
     stop('M6_LIVE_RESERVATION_UNTRUSTED');
   return Object.freeze(value);
  },{maxWait:3000,timeout:10000});
 };
}
async function bootstrapM6LiveEvidenceHost({env=process.env,PrismaClient,transport=globalThis.fetch}={}){
 if(env.STORVEX_M6_LIVE_HOST_BOOTSTRAP_ENABLED!=='true')return null;
 if(!allowed(env)||typeof transport!=='function')stop('M6_LIVE_BOOTSTRAP_DENIED');
 const {readerUrl,recorderUrl}=scopedUrls(env);
 const Prisma=PrismaClient||require('@prisma/client').PrismaClient;
 const readerDb=new Prisma({datasources:{db:{url:readerUrl}}});
 const recorderDb=new Prisma({datasources:{db:{url:recorderUrl}}});
 try{
  await proveLogin(readerDb,READER_LOGIN);
  await proveLogin(recorderDb,RECORDER_LOGIN);
  // The reader function must be installed and permissioned independently.
  // Do not substitute the synthetic M6 test reservation table.
  const loadCommitted=createRestrictedLoadCommitted(readerDb,env);
  if(await loadCommitted('m6_live_preflight_absent_000000')!==null)
   stop('M6_LIVE_PREFLIGHT_MUST_BE_EMPTY');
  const {createM6LiveEvidenceHost}=require('./marketplaceM6LiveEvidenceHost');
  const host=createM6LiveEvidenceHost({env,readerDb,recorderDb,loadCommitted,transport});
  return Object.freeze({host,close:async()=>{
   await Promise.allSettled([readerDb.$disconnect(),recorderDb.$disconnect()]);
  }});
 }catch(err){
  await Promise.allSettled([readerDb.$disconnect(),recorderDb.$disconnect()]);
  throw err;
 }
}
module.exports=Object.freeze({bootstrapM6LiveEvidenceHost,scopedUrls,allowed});
