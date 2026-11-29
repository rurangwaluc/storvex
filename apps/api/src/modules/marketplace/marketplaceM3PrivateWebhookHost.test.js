"use strict";
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createM3PrivateWebhookHost,createM3CommittedAttemptReader,bootstrapM3PrivateWebhookHost}=require('./marketplaceM3PrivateWebhookHost');
const ENV={NODE_ENV:'development',STORVEX_MARKETPLACE_FLW_SANDBOX:'true',STORVEX_M3_SIGNED_WEBHOOK_QUEUE_ENABLED:'true',STORVEX_M3_PRIVATE_WEBHOOK_HOST_ENABLED:'true',FLUTTERWAVE_LIVE_ENABLED:'false',STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED:'false',DATABASE_URL:'postgresql://app:pass@127.0.0.1/storvex_local',STORVEX_M3_WEBHOOK_READER_DATABASE_URL:'postgresql://storvex_marketplace_m3_webhook_reader_login:pass@127.0.0.1/storvex_local',STORVEX_M3_WEBHOOK_PRODUCER_DATABASE_URL:'postgresql://storvex_marketplace_m3_webhook_producer_login:pass@127.0.0.1/storvex_local'};
const REF='m3_checkout_12345678';
const candidate={source:'RESTRICTED_POSTGRES_COMMITTED_ATTEMPT',reference:REF,tenantId:'tenant_1',recordId:'attempt_1',provider:'FLUTTERWAVE',providerTransactionId:'1234',currency:'RWF',status:'PENDING',tenantOwned:true,stockReserved:true,financialOperationsEnabled:false,payoutAuthorized:false};
function readerDb(c=candidate,role='storvex_marketplace_m3_webhook_reader'){
 let calls=[];
 const db={$transaction:async fn=>fn({$executeRaw:async()=>{calls.push('role');},$queryRaw:async strings=>{const query=String(strings[0]);calls.push(query);return query.includes('current_user AS role')?[{role,superuser:false,bypassrls:false,canlogin:false,permitted:true,direct_update:false}]:[{candidate:c}]}})};
 return {db,calls};
}
function producerDb(){let called=0;return {get called(){return called},$transaction:async fn=>fn({$executeRaw:async()=>{},$queryRaw:async strings=>{const query=String(strings[0]);if(query.includes('current_user AS role'))return [{role:'storvex_web05_queue_producer',login:false,superuser:false,bypass_rls:false,create_role:false,enqueue_execute:true,m3_enqueue_execute:true,lease_execute:false,direct_insert:false}];called++;return [{result:{jobId:'00000000-0000-0000-0000-000000000001',state:'PENDING',financialReleaseAuthorized:false}}]}})};}
test('disabled host cannot build without flags',()=>{const r=readerDb();assert.throws(()=>createM3PrivateWebhookHost({env:{...ENV,STORVEX_M3_PRIVATE_WEBHOOK_HOST_ENABLED:'false'},readerDb:r.db,producerDb:producerDb()}),/DISABLED/)});
test('production and live posting disabled at boundary',()=>{const r=readerDb();for(const patch of [{NODE_ENV:'production'},{FLUTTERWAVE_LIVE_ENABLED:'true'},{STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED:'true'}])assert.throws(()=>createM3PrivateWebhookHost({env:{...ENV,...patch},readerDb:r.db,producerDb:producerDb()}));});
test('reader verifies SQL role and atomically bound provider identity',async()=>{const r=readerDb();assert.deepEqual(await createM3CommittedAttemptReader({db:r.db})(REF,1234),candidate);assert.equal(r.calls[0],'role');});
test('missing reference returns null and does not queue',async()=>{const r=readerDb(null);assert.equal(await createM3CommittedAttemptReader({db:r.db})(REF,1234),null);});
test('invalid provider identity, forged role and extra fields rejected',async()=>{const load=createM3CommittedAttemptReader({db:readerDb().db});await assert.rejects(load(REF,0));await assert.rejects(load(REF,'1234'));await assert.rejects(createM3CommittedAttemptReader({db:readerDb(candidate,'postgres').db})(REF,1234));await assert.rejects(createM3CommittedAttemptReader({db:readerDb({...candidate,checkoutAuthorized:true}).db})(REF,1234));});
test('provider identity mismatch from SQL is rejected',async()=>{await assert.rejects(createM3CommittedAttemptReader({db:readerDb({...candidate,providerTransactionId:'9999'}).db})(REF,1234));});
test('real host composes restricted binder and WEB05 queue producer',async()=>{const r=readerDb(),p=producerDb(),h=createM3PrivateWebhookHost({env:ENV,readerDb:r.db,producerDb:p});const a=await h.loadCommittedAttempt(REF,1234);const ack=await h.host.enqueue({kind:'PAYMENT',tenantId:a.tenantId,recordId:a.recordId,reference:a.reference,transactionId:1234});assert.equal(ack.financialReleaseAuthorized,false);assert.equal(p.called,1);});
test('no producer acknowledgement means no false success',async()=>{const r=readerDb(),p=producerDb();p.$transaction=async()=>{throw Error('SQL unavailable')};const h=createM3PrivateWebhookHost({env:ENV,readerDb:r.db,producerDb:p});await assert.rejects(h.host.enqueue({kind:'PAYMENT',tenantId:'tenant_1',recordId:'attempt_1',reference:REF,transactionId:1234}));});
test('bootstrap disabled never makes DB clients',async()=>{let n=0;assert.equal(await bootstrapM3PrivateWebhookHost({env:{...ENV,STORVEX_M3_PRIVATE_WEBHOOK_HOST_ENABLED:'false'},Prisma:class{constructor(){n++}}}),null);assert.equal(n,0);});
test('bootstrap rejects shared DB logins before clients',async()=>{let n=0;await assert.rejects(bootstrapM3PrivateWebhookHost({env:{...ENV,STORVEX_M3_WEBHOOK_READER_DATABASE_URL:ENV.DATABASE_URL},Prisma:class{constructor(){n++}}}));assert.equal(n,0);});
test('bootstrap proves SQL reader and producer role before returning callbacks',async()=>{
 const seen=[];
 class MockPrisma {
  constructor({datasources}) { this.username=new URL(datasources.db.url).username;seen.push(this); }
  async $queryRaw(){return [{role:this.username,superuser:false,bypassrls:false,createrole:false,inherit:false}];}
  async $transaction(fn){return fn({
   $executeRaw:async()=>{},
   $queryRaw:async strings=>{
    const q=String(strings[0]);
    if(q.includes('marketplaceM3BindWebhookQueueCandidate') && !q.includes('has_function_privilege'))return [{candidate:null}];
    if(q.includes('marketplaceWeb05EnqueueVerification'))return [{role:'storvex_web05_queue_producer',canlogin:false,superuser:false,bypassrls:false,permitted:true,m3_permitted:true,direct_insert:false}];
    return [{role:'storvex_marketplace_m3_webhook_reader',canlogin:false,superuser:false,bypassrls:false,permitted:true,direct_update:false}];
   },
  });}
  async $disconnect(){this.closed=true;}
 }
 const host=await bootstrapM3PrivateWebhookHost({env:ENV,Prisma:MockPrisma});
 assert.equal(typeof host.loadCommittedAttempt,'function');
 assert.equal(typeof host.host.enqueue,'function');
 await host.close();assert(seen.every(x=>x.closed));
});
test('recovery bootstrap requires and exposes a distinct restricted worker login',async()=>{
 const workerEnv={...ENV,STORVEX_M3_RECOVERY_ENABLED:'true',
  STORVEX_M3_WEB05_WORKER_DATABASE_URL:'postgresql://storvex_web05_custody_login:pass@127.0.0.1/storvex_local',
  STORVEX_MARKETPLACE_FLW_TEST_SECRET:'FLWSECK_TEST-placeholder123'};
 const seen=[];
 class MockPrisma {
  constructor({datasources}){this.username=new URL(datasources.db.url).username;seen.push(this);}
  async $queryRaw(){return [{role:this.username,superuser:false,bypassrls:false,createrole:false,inherit:false}];}
  async $transaction(fn){return fn({$executeRaw:async()=>{},$queryRaw:async strings=>{
   const q=String(strings[0]);
   if(q.includes('marketplaceM3BindWebhookQueueCandidate')&&!q.includes('has_function_privilege'))return [{candidate:null}];
   if(q.includes('marketplaceWeb05EnqueueVerification'))return [{role:'storvex_web05_queue_producer',canlogin:false,superuser:false,bypassrls:false,permitted:true,m3_permitted:true,direct_insert:false}];
   return [{role:'storvex_marketplace_m3_webhook_reader',canlogin:false,superuser:false,bypassrls:false,permitted:true,direct_update:false}];
  }});}
  async $disconnect(){this.closed=true;}
 }
 const host=await bootstrapM3PrivateWebhookHost({env:workerEnv,Prisma:MockPrisma});
 assert.equal(typeof host.processOnce,'function');
 assert.equal(seen.length,3);await host.close();assert(seen.every(x=>x.closed));
});
test('recovery bootstrap rejects a shared worker login before clients are created',async()=>{
 let made=0;
 await assert.rejects(bootstrapM3PrivateWebhookHost({env:{...ENV,
  STORVEX_M3_RECOVERY_ENABLED:'true',
  STORVEX_M3_WEB05_WORKER_DATABASE_URL:ENV.STORVEX_M3_WEBHOOK_PRODUCER_DATABASE_URL,
  STORVEX_MARKETPLACE_FLW_TEST_SECRET:'FLWSECK_TEST-placeholder123'},
  Prisma:class{constructor(){made++;}}}));
 assert.equal(made,0);
});

// Isolated-clone opt-in: verify URL scoping before creating any Prisma client.
test('isolated M3 acceptance clone requires exact explicit opt-in and loopback',async()=>{
 const clone='storvex_m3_accept_1794654862_22898';
 const cloneEnv={...ENV,FLUTTERWAVE_LIVE_ENABLED:'false',
  DATABASE_URL:`postgresql://app:pass@127.0.0.1/${clone}`,
  STORVEX_M3_WEBHOOK_READER_DATABASE_URL:`postgresql://storvex_marketplace_m3_webhook_reader_login:pass@127.0.0.1/${clone}`,
  STORVEX_M3_WEBHOOK_PRODUCER_DATABASE_URL:`postgresql://storvex_marketplace_m3_webhook_producer_login:pass@127.0.0.1/${clone}`};
 const expectReject=async env=>{
  let created=0;
  await assert.rejects(bootstrapM3PrivateWebhookHost({env,Prisma:class{constructor(){created++;}}}));
  assert.equal(created,0);
 };
 await expectReject(cloneEnv);
 await expectReject({...cloneEnv,STORVEX_M3_ISOLATED_ACCEPTANCE_DATABASE:'storvex_m3_accept_123'});
 await expectReject({...cloneEnv,STORVEX_M3_ISOLATED_ACCEPTANCE_DATABASE:clone,FLUTTERWAVE_LIVE_ENABLED:'true'});
 await expectReject({...cloneEnv,STORVEX_M3_ISOLATED_ACCEPTANCE_DATABASE:clone,DATABASE_URL:cloneEnv.DATABASE_URL.replace('127.0.0.1','db.example.invalid'),STORVEX_M3_WEBHOOK_READER_DATABASE_URL:cloneEnv.STORVEX_M3_WEBHOOK_READER_DATABASE_URL.replace('127.0.0.1','db.example.invalid'),STORVEX_M3_WEBHOOK_PRODUCER_DATABASE_URL:cloneEnv.STORVEX_M3_WEBHOOK_PRODUCER_DATABASE_URL.replace('127.0.0.1','db.example.invalid')});
 await expectReject({...ENV,STORVEX_M3_ISOLATED_ACCEPTANCE_DATABASE:clone});
 // A correct clone opt-in passes URL validation and reaches Prisma bootstrapping.
 let created=0;
 await assert.rejects(bootstrapM3PrivateWebhookHost({env:{...cloneEnv,STORVEX_M3_ISOLATED_ACCEPTANCE_DATABASE:clone},Prisma:class{constructor(){created++;} async $queryRaw(){throw Error('mock stopped before connection')} async $disconnect(){}}}));
 assert.equal(created,2);
});
