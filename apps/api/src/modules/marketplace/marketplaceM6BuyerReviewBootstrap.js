'use strict';
/** Development/test-only, default-disabled M6 authenticated buyer custody host.
 * Requires two independent *restricted login* Prisma connections. Never supplies
 * application Prisma or production credentials. No provider calls.
 */
const {createM6RestrictedCustodyHost}=require('./marketplaceM6RestrictedCustodyHost');
const DB='storvex_m6_positive_acceptance_20261123_pg15';
const ROLE=/^[a-z_][a-z_0-9]{3,90}$/;
function error(code){const e=new Error(code);e.code=code;throw e;}
function allowed(env){return ['test','development'].includes(env.NODE_ENV)&&
  env.STORVEX_M6_BUYER_HOST_BOOTSTRAP_ENABLED==='true'&&
  env.STORVEX_M6_CUSTODY_BRIDGE_REVIEW_ENABLED==='true'&&
  env.STORVEX_M6_BUYER_HTTP_REVIEW_ENABLED==='true'&&
  env.FLUTTERWAVE_LIVE_ENABLED!=='true'&&
  env.STORVEX_M6_LIVE_PILOT_ENABLED!=='true'&&
  env.STORVEX_MARKETPLACE_FLW_SANDBOX!=='false';}
function parseScoped(env){
  const w=env.STORVEX_M6_BUYER_REVIEW_WRITER_DATABASE_URL;
  const r=env.STORVEX_M6_BUYER_REVIEW_READER_DATABASE_URL;
  let a,b;try{a=new URL(w);b=new URL(r);}catch{error('M6_REVIEW_URL_MISSING');}
  if(!w||!r||w===r||w===env.DATABASE_URL||r===env.DATABASE_URL||
     w===env.DIRECT_URL||r===env.DIRECT_URL)error('M6_REVIEW_DATABASE_REUSE_DENIED');
  for(const u of [a,b]){
    if(!['postgres:','postgresql:'].includes(u.protocol)||!u.username||!u.password||
       decodeURIComponent(u.pathname.slice(1))!==DB||u.hash||
       (u.hostname!=='localhost'&&u.hostname!=='127.0.0.1')||
       u.port!=='55469')error('M6_REVIEW_DATABASE_SCOPE_DENIED');
    const socket=u.searchParams.get('host');
    if(socket && !/^\/home\/[^/]+\/\.local\/share\/storvex\/m6-schema-bootstrap-[A-Za-z0-9_-]+\/socket$/.test(socket))
      error('M6_REVIEW_SOCKET_SCOPE_DENIED');
  }
  if(a.username===b.username)error('M6_REVIEW_SEPARATE_LOGINS_REQUIRED');
  const writerRole=env.STORVEX_M6_BUYER_REVIEW_WRITER_LOGIN_ROLE;
  const readerRole=env.STORVEX_M6_BUYER_REVIEW_READER_LOGIN_ROLE;
  if(!ROLE.test(writerRole||'')||!ROLE.test(readerRole||'')||writerRole===readerRole||
     decodeURIComponent(a.username)!==writerRole||decodeURIComponent(b.username)!==readerRole)
    error('M6_REVIEW_LOGIN_ROLE_CONFIG_DENIED');
  const origin=env.STORVEX_M6_BUYER_REVIEW_ORIGIN;
  if(!/^https?:\/\/[^/?#\s]+$/.test(origin||''))error('M6_REVIEW_ORIGIN_DENIED');
  return {w,r,writerRole,readerRole,origin};
}
async function proveLogin(db,role,granted){
  const rows=await db.$queryRaw`SELECT current_user::text AS role,
    r.rolsuper AS superuser,r.rolbypassrls AS bypassrls,
    r.rolcreaterole AS createrole,
    pg_has_role(current_user, ${granted}, 'MEMBER') AS can_set_role,
    has_table_privilege(current_user,'public."MarketplacePaymentIntent"','INSERT,UPDATE,DELETE') AS direct_payment_write,
    has_table_privilege(current_user,'public."MarketplaceLedgerEntry"','INSERT,UPDATE,DELETE') AS direct_ledger_write
    FROM pg_catalog.pg_roles r WHERE r.rolname=current_user`;
  const p=Array.isArray(rows)&&rows.length===1?rows[0]:null;
  if(!p||p.role!==role||p.superuser!==false||p.bypassrls!==false||
     p.createrole!==false||p.can_set_role!==true||p.direct_payment_write!==false||
     p.direct_ledger_write!==false)error('M6_REVIEW_LOGIN_PRIVILEGES_DENIED');
}
async function bootstrapM6BuyerReviewHost({env=process.env,PrismaClient}={}){
  if(env.STORVEX_M6_BUYER_HOST_BOOTSTRAP_ENABLED!=='true')return null;
  if(!allowed(env))error('M6_REVIEW_BOOTSTRAP_DISABLED');
  const conf=parseScoped(env);
  const Prisma=PrismaClient||require('@prisma/client').PrismaClient;
  const writer=new Prisma({datasources:{db:{url:conf.w}}});
  let reader;
  try{
    reader=new Prisma({datasources:{db:{url:conf.r}}});
    await proveLogin(writer,conf.writerRole,'storvex_marketplace_m6_live_checkout_writer');
    await proveLogin(reader,conf.readerRole,'storvex_marketplace_m6_live_custody_reader');
    const host=createM6RestrictedCustodyHost({env,writerDb:writer,readerDb:reader,origin:conf.origin});
    return Object.freeze({host,close:async()=>{
      await Promise.allSettled([writer.$disconnect(),reader.$disconnect()]);
    }});
  }catch(e){
    await Promise.allSettled([writer.$disconnect(),reader?.$disconnect?.()]);
    throw e;
  }
}
module.exports=Object.freeze({bootstrapM6BuyerReviewHost,parseScoped,allowed});
