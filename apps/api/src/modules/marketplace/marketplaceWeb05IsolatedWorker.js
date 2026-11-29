"use strict";
/* WEB-05 staged isolated custody worker. No credentials, routes, finance writes,
 * or startup side effects. A worker process must use an independently
 * provisioned restricted connection; the regular app Prisma client is refused.
 */
const {createWeb05CustodyWorker}=require("./marketplaceWeb05CustodyWorker");
const ROLE="storvex_web05_custody_runtime";
function deny(){throw new Error("WEB05_WORKER_DATABASE_NOT_ISOLATED");}
async function assertRestrictedCustodyConnection(db){
  if(typeof db?.$queryRaw!=="function") deny();
  // Database-derived identity and privilege tests. Never trust env role labels.
  const rows=await db.$queryRaw`
    SELECT current_user::text AS role,
      r.rolcanlogin AS can_login,
      r.rolsuper AS is_superuser,
      r.rolbypassrls AS bypass_rls,
      r.rolcreaterole AS can_create_role,
      has_function_privilege(current_user,
        'public."marketplaceWeb05CaptureEvidence"(text,text,text,text,text,text,bigint,text,timestamp with time zone)',
        'EXECUTE') AS can_capture,
      has_table_privilege(current_user, 'public."MarketplaceVerifiedTransaction"', 'INSERT,UPDATE,DELETE') AS transaction_write,
      has_table_privilege(current_user, 'public."MarketplaceSettlement"', 'INSERT,UPDATE,DELETE') AS settlement_write,
      has_table_privilege(current_user, 'public."MarketplaceWeb05PaymentReceiptCustody"', 'INSERT,UPDATE,DELETE') AS receipt_write,
      has_table_privilege(current_user, 'public."MarketplaceWeb05TransferCustody"', 'INSERT,UPDATE,DELETE') AS transfer_write
    FROM pg_catalog.pg_roles r WHERE r.rolname=current_user
  `;
  if(!Array.isArray(rows)||rows.length!==1) deny();
  const v=rows[0];
  if(v.role!==ROLE || v.can_login!==false || v.is_superuser!==false ||
     v.bypass_rls!==false || v.can_create_role!==false || v.can_capture!==true ||
     v.transaction_write!==false || v.settlement_write!==false ||
     v.receipt_write!==false || v.transfer_write!==false) deny();
  return true;
}
function createIsolatedWeb05CustodyWorker({enabled=false,db,loadExpected,transport,secretKey}={}){
  const worker=createWeb05CustodyWorker({enabled:enabled===true,db,loadExpected,transport,secretKey});
  return Object.freeze({
    async run(job){
      if(enabled!==true) throw new Error("WEB05_WORKER_DISABLED");
      // Never attempt provider network requests until database role is attested.
      await assertRestrictedCustodyConnection(db);
      return worker.run(job);
    }
  });
}
module.exports=Object.freeze({assertRestrictedCustodyConnection,createIsolatedWeb05CustodyWorker});
