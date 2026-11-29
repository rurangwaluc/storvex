'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createM3PaymentFinalizationHost:create}=require('./marketplaceM3PaymentFinalizationHost');

const env={NODE_ENV:'development',STORVEX_MARKETPLACE_FLW_SANDBOX:'true',
  FLUTTERWAVE_LIVE_ENABLED:'false',STORVEX_PRIVATE_FINALIZER_ENABLED:'true',
  STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED:'true',
  STORVEX_M3_FINANCIAL_RECOVERY_ENABLED:'true'};
const job={jobId:'12345678-1234-1234-1234-123456789abc',kind:'PAYMENT',
  tenantId:'tenant_1',recordId:'attempt_1',leaseToken:'a'.repeat(32)};

function db({complete=true}={}) {
  const calls=[];
  const tx={
    async $executeRaw(strings){calls.push(strings.join('?'));return 0;},
    async $queryRaw(strings){
      const sql=strings.join('?');calls.push(sql);
      if(sql.includes('FROM pg_catalog.pg_roles')) return [{role:'storvex_web05_custody_runtime',
        can_login:false,is_superuser:false,bypass_rls:false,can_create_role:false,
        can_capture:true,transaction_write:false,settlement_write:false,
        receipt_write:false,transfer_write:false}];
      if(sql.includes('marketplaceWeb05LeaseVerification')) return [{job}];
      if(sql.includes('marketplaceM3CompleteAttemptVerification')) return [{ok:complete}];
      if(sql.includes('marketplaceWeb05RetryVerification')) return [{ok:true}];
      throw Error('UNEXPECTED_SQL');
    }
  };
  return {calls,$transaction:fn=>fn(tx)};
}

test('restricted queue lease is finalized and acknowledged',async()=>{
  const queueDb=db();let ids;
  const host=create({enabled:true,postingApproved:true,env,queueDb,
    finalizer:{finalize:async value=>{ids=value;return {status:'VERIFIED_POSTED',
      disposition:'NEW',ledgerEventId:'be08_event_1',
      paymentIntentStatus:'PAID',
      financialReleaseAuthorized:false,payoutAuthorized:false};}}});
  const result=await host.processOnce();
  assert.deepEqual(ids,{tenantId:'tenant_1',attemptId:'attempt_1'});
  assert.equal(result.processed,true);
  assert.equal(result.paymentIntentStatus,'PAID');
  assert.ok(queueDb.calls.some(sql=>sql.includes('marketplaceM3CompleteAttemptVerification')));
});
test('ack denial invokes restricted retry',async()=>{
  const queueDb=db({complete:false});
  const host=create({enabled:true,postingApproved:true,env,queueDb,
    finalizer:{finalize:async()=>({status:'VERIFIED_POSTED',disposition:'DUPLICATE',
      ledgerEventId:'be08_event_1',paymentIntentStatus:'PAID',financialReleaseAuthorized:false,payoutAuthorized:false})}});
  await assert.rejects(host.processOnce(),{code:'SVX_M3_FINANCIAL_RECOVERY_RETRY_REQUIRED'});
  assert.ok(queueDb.calls.some(sql=>sql.includes('marketplaceWeb05RetryVerification')));
});
