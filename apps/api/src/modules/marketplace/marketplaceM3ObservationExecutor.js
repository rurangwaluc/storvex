'use strict';
// Private TEST-only worker integration. No browser route or payment authority.
const {loadSellerOwnershipReview, SQL: READ_SQL}=require('./marketplaceSellerOwnershipReader');
const {recordFlutterwaveTestSellerObservation,SQL: WRITE_SQL}=require('./marketplaceM3ProviderObservationWriter');
const ID=/^[A-Za-z0-9_-]{12,100}$/;
const ROLE=/^[A-Za-z_][A-Za-z0-9_]{2,62}$/;
const ERROR='M3_OBSERVATION_EXECUTOR_UNAVAILABLE';
function deny(){const e=new Error(ERROR);e.code=ERROR;throw e;}
function safeUrl(value){
  try { const u=new URL(value);return ['postgres:','postgresql:'].includes(u.protocol)&&u.hostname&&u.pathname.length>1; }
  catch{return false;}
}
function createM3ObservationExecutor({env=process.env, clientFactory, fetchImpl}={}){
  if(env.NODE_ENV!=='development'||env.STORVEX_MARKETPLACE_FLW_SANDBOX!=='true'||
     env.FLUTTERWAVE_LIVE_ENABLED!=='false'||env.STORVEX_M3_OBSERVATION_EXECUTOR_ENABLED!=='true'||
     !safeUrl(env.STORVEX_BUYER_CHECKOUT_RESTRICTED_DATABASE_URL)||
     !safeUrl(env.STORVEX_M3_OBSERVATION_RESTRICTED_DATABASE_URL)||
     env.STORVEX_M3_OBSERVATION_RESTRICTED_DATABASE_URL===env.DATABASE_URL||
     env.STORVEX_M3_OBSERVATION_RESTRICTED_DATABASE_URL===env.DIRECT_URL||
     env.STORVEX_M3_OBSERVATION_RESTRICTED_DATABASE_URL===env.STORVEX_BUYER_CHECKOUT_RESTRICTED_DATABASE_URL||
     !ROLE.test(env.STORVEX_BUYER_CHECKOUT_RESTRICTED_ROLE||'')||
     env.STORVEX_M3_OBSERVATION_RESTRICTED_ROLE!=='storvex_marketplace_m3_observer_test'||
     typeof env.STORVEX_MARKETPLACE_FLW_TEST_SECRET!=='string'||
     !/^FLWSECK_TEST-[A-Za-z0-9_-]+$/.test(env.STORVEX_MARKETPLACE_FLW_TEST_SECRET)||
     !/^[A-Za-z0-9_-]{32,}$/.test(env.STORVEX_SELLER_DESTINATION_HMAC_SECRET||''))deny();
  const factory=clientFactory||((url)=>{const {PrismaClient}=require('@prisma/client');return new PrismaClient({datasources:{db:{url}}});});
  const transport=fetchImpl||globalThis.fetch;
  if(typeof transport!=='function')deny();
  async function query(url, role, sql, params){
    if(!((sql===READ_SQL&&params.length===2&&role===env.STORVEX_BUYER_CHECKOUT_RESTRICTED_ROLE)||
         (sql===WRITE_SQL&&params.length===4&&role===env.STORVEX_M3_OBSERVATION_RESTRICTED_ROLE)))deny();
    let client;
    try {
      client=factory(url);
      if(!client||typeof client.$queryRawUnsafe!=='function'||typeof client.$disconnect!=='function')deny();
      const rows=await client.$queryRawUnsafe(`SELECT current_user::text AS role,
          r.rolsuper AS superuser,r.rolbypassrls AS bypassrls,
          has_table_privilege(current_user,'public."MarketplaceVerifiedTransaction"','INSERT') AS can_verify_write,
          has_table_privilege(current_user,'public."MarketplaceLedgerEvent"','INSERT') AS can_journal_write,
          has_table_privilege(current_user,'public."MarketplaceSellerVerifiedAuthorityEvidence"','INSERT,UPDATE,DELETE') AS can_change_evidence,
          has_function_privilege(current_user,'public."marketplaceM3CommitSellerProviderObservation"(text,text,text,text)','EXECUTE') AS can_observe
          FROM pg_catalog.pg_roles r WHERE r.rolname=current_user`);
      if(!Array.isArray(rows)||rows.length!==1||rows[0].role!==role||rows[0].superuser!==false||
         rows[0].bypassrls!==false||rows[0].can_verify_write!==false||rows[0].can_journal_write!==false||
         rows[0].can_change_evidence!==false||
         rows[0].can_observe!==(sql===WRITE_SQL))deny();
      return await client.$queryRawUnsafe(sql,...params);
    } catch {deny();}
    finally {if(client&&typeof client.$disconnect==='function')await client.$disconnect();}
  }
  let active=false;
  return Object.freeze({
    async observe({attemptId,reference}={}){
      if(active||!ID.test(attemptId||'')||!ID.test(reference||''))deny();
      active=true;
      try {
        const restrictedDb=Object.freeze({roleVerified:true,canPostFinancials:false,canTransfer:false});
        const candidate=await loadSellerOwnershipReview({attemptId,reference,restrictedDb,
          runRestricted:async(_db,{sql,params})=>query(env.STORVEX_BUYER_CHECKOUT_RESTRICTED_DATABASE_URL,env.STORVEX_BUYER_CHECKOUT_RESTRICTED_ROLE,sql,params)});
        if(candidate.status!=='PENDING_VERIFICATION')deny();
        return await recordFlutterwaveTestSellerObservation({attemptId,reference,
          tenantId:candidate.tenantId,env,fetchImpl:transport,
          loadCandidate:async({tenantId})=>{
            if(tenantId!==candidate.tenantId)deny();
            return candidate;
          },
          runObservationWrite:({sql,params})=>query(env.STORVEX_M3_OBSERVATION_RESTRICTED_DATABASE_URL,env.STORVEX_M3_OBSERVATION_RESTRICTED_ROLE,sql,params)});
      } catch {deny();}
      finally {active=false;}
    }
  });
}
module.exports=Object.freeze({createM3ObservationExecutor});
