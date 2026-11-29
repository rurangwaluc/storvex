'use strict';
/* STORVEX WEB-05 -- trusted INTERNAL producer only.
 * The caller must own a server-authorized reference. Never expose as an HTTP route.
 * Use a separate restricted producer connection; NEVER the custody worker login.
 * The protected SQL loader independently revalidates eligibility.
 */
const ID=/^[A-Za-z0-9_-]{1,100}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function deny(code){throw Object.assign(new Error(code),{code});}
function createWeb05TrustedTaskProducer({enabled=false,db,paymentAttemptMode=false}={}) {
  return Object.freeze({
    async enqueue(record) {
      if(enabled!==true) deny('WEB05_PRODUCER_DISABLED');
      if(!record || typeof record!=='object' || Array.isArray(record) ||
         Object.keys(record).sort().join(',')!=='kind,recordId,tenantId' ||
         !['PAYMENT','TRANSFER'].includes(record.kind) ||
         !ID.test(record.tenantId||'') || !ID.test(record.recordId||''))
         deny('WEB05_PRODUCER_INVALID_RECORD');
      if(typeof db?.$transaction!=='function')deny('WEB05_PRODUCER_DB_REQUIRED');
      return db.$transaction(async tx=>{
        if(typeof tx?.$queryRaw!=='function' || typeof tx?.$executeRaw!=='function')
          deny('WEB05_PRODUCER_TRANSACTION_REQUIRED');
        await tx.$executeRaw`SET LOCAL ROLE storvex_web05_queue_producer`;
        const identity=await tx.$queryRaw`
          SELECT current_user AS role,
            r.rolcanlogin AS login, r.rolsuper AS superuser,
            r.rolbypassrls AS bypass_rls, r.rolcreaterole AS create_role,
            has_function_privilege(current_user,
              'public."marketplaceWeb05EnqueueVerification"(text,text,text)', 'EXECUTE') AS enqueue_execute,
            has_function_privilege(current_user,
              'public."marketplaceM3EnqueueAttemptVerification"(text,text)', 'EXECUTE') AS m3_enqueue_execute,
            has_function_privilege(current_user,
              'public."marketplaceWeb05LeaseVerification"()', 'EXECUTE') AS lease_execute,
            has_table_privilege(current_user,
              'public."MarketplaceWeb05VerificationTask"', 'INSERT') AS direct_insert
          FROM pg_roles r WHERE r.rolname=current_user`;
        const role=Array.isArray(identity)&&identity.length===1?identity[0]:null;
        if(!role || role.role!=='storvex_web05_queue_producer'||role.login!==false||
           role.superuser!==false||role.bypass_rls!==false||role.create_role!==false||
           role.enqueue_execute!==true||
           role.m3_enqueue_execute!==(paymentAttemptMode===true)||
           role.lease_execute!==false||role.direct_insert!==false)
           deny('WEB05_PRODUCER_ROLE_UNTRUSTED');
        let rows;
        if(paymentAttemptMode===true){
          if(record.kind!=='PAYMENT')deny('WEB05_PRODUCER_M3_PAYMENT_ONLY');
          rows=await tx.$queryRaw`
            SELECT public."marketplaceM3EnqueueAttemptVerification"(
              ${record.tenantId},${record.recordId}) AS result`;
        }else{
          rows=await tx.$queryRaw`
            SELECT public."marketplaceWeb05EnqueueVerification"(
              ${record.kind},${record.tenantId},${record.recordId}) AS result`;
        }
        const result=Array.isArray(rows)&&rows.length===1?rows[0]?.result:null;
        if(!result || Object.keys(result).sort().join(',')!==
           'financialReleaseAuthorized,jobId,state'||
           !UUID.test(result.jobId||'') ||
           !['PENDING','LEASED','DONE','EXHAUSTED'].includes(result.state) ||
           result.financialReleaseAuthorized!==false)
           deny('WEB05_PRODUCER_UNTRUSTED_ACK');
        return Object.freeze({jobId:result.jobId,state:result.state,
          financialReleaseAuthorized:false});
      }, {maxWait:3000,timeout:10000});
    }
  });
}
module.exports=Object.freeze({createWeb05TrustedTaskProducer});
