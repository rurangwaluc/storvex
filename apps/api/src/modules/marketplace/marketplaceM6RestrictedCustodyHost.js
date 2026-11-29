'use strict';
/** Review-only injected host for existing M6 customer HTTP route.
 * No credentials, Prisma client construction, endpoint mounting or provider calls.
 * Writer/reader MUST be distinct restricted database clients supplied by the trusted
 * in-process server bootstrap. The real role checks run in PostgreSQL.
 */
const READER='storvex_marketplace_m6_live_custody_reader';
const FUNC='public."marketplaceM6LoadCommittedLiveReservation"(text)';
const REF=/^svx_live_[A-Za-z0-9_-]{12,90}$/;
const ORIGIN=/^https?:\/\/[^/\s?#]+$/;
function deny(){throw new Error('M6_RESTRICTED_HOST_DISABLED_OR_UNCONFIGURED');}
function createM6RestrictedCustodyHost({env=process.env,writerDb,readerDb,origin}={}){
  if(!['test','development'].includes(env.NODE_ENV)||
     env.STORVEX_M6_CUSTODY_BRIDGE_REVIEW_ENABLED!=='true'||
     env.STORVEX_M6_BUYER_HTTP_REVIEW_ENABLED!=='true'||
     env.FLUTTERWAVE_LIVE_ENABLED==='true'||env.STORVEX_M6_LIVE_PILOT_ENABLED==='true'||
     typeof env.STORVEX_M6_REFERENCE_HMAC_KEY!=='string'||env.STORVEX_M6_REFERENCE_HMAC_KEY.length<32||
     !writerDb||!readerDb||writerDb===readerDb||
     typeof writerDb.$transaction!=='function'||typeof readerDb.$transaction!=='function'||
     typeof origin!=='string'||!ORIGIN.test(origin))deny();
  const loadCommitted=async reference=>{
    if(typeof reference!=='string'||!REF.test(reference))deny();
    return readerDb.$transaction(async tx=>{
      await tx.$executeRaw`SET LOCAL ROLE storvex_marketplace_m6_live_custody_reader`;
      const proof=await tx.$queryRaw`SELECT current_user::text AS role,
        r.rolsuper AS superuser, r.rolbypassrls AS bypassrls,
        r.rolcanlogin AS canlogin,
        has_function_privilege(current_user,
          'public."marketplaceM6LoadCommittedLiveReservation"(text)','EXECUTE') AS can_execute,
        has_table_privilege(current_user,'public."MarketplacePaymentIntent"','INSERT,UPDATE,DELETE') AS direct_payment_write,
        has_table_privilege(current_user,'public."MarketplaceLedgerEntry"','INSERT,UPDATE,DELETE') AS direct_ledger_write
        FROM pg_catalog.pg_roles r WHERE r.rolname=current_user`;
      const p=Array.isArray(proof)&&proof.length===1?proof[0]:null;
      if(!p||p.role!==READER||p.superuser!==false||p.bypassrls!==false||
        p.canlogin!==false||p.can_execute!==true||p.direct_payment_write!==false||
        p.direct_ledger_write!==false)deny();
      const rows=await tx.$queryRaw`SELECT public."marketplaceM6LoadCommittedLiveReservation"(${reference}) AS reservation`;
      if(!Array.isArray(rows)||rows.length!==1||!rows[0]||
        !rows[0].reservation||rows[0].reservation.source!=='RESTRICTED_POSTGRES_COMMITTED_CUSTODY'||
        rows[0].reservation.reference!==reference)deny();
      return rows[0].reservation;
    },{maxWait:3000,timeout:10000});
  };
  return Object.freeze({origin,writerDb,loadCommitted});
}
/** Idempotent setting is prohibited: server bootstrap must not silently replace an existing host. */
function attachM6RestrictedCustodyHost(app,opts){
  if(!app||!app.locals||Object.prototype.hasOwnProperty.call(app.locals,'storvexM6CustodyReview'))deny();
  const host=createM6RestrictedCustodyHost(opts);
  app.locals.storvexM6CustodyReview=host;
  return host;
}
module.exports=Object.freeze({createM6RestrictedCustodyHost,attachM6RestrictedCustodyHost});
