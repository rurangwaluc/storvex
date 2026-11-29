"use strict";
const {test}=require('node:test'),assert=require('node:assert/strict'),Module=require('node:module');
const {createM6RestrictedEvidenceRecorder}=require('./marketplaceM6RestrictedEvidenceRecorder');
const evidence={source:'FLUTTERWAVE_V3_LIVE_AUTHENTICATED_GET',tenantId:'11111111-1111-4111-8111-111111111111',reference:'svx_live_pilot_123456789',providerTransactionId:'1234567',amount:'125000',evidenceSha256:'a'.repeat(64),paymentVerifiedByProvider:true,settlementReconciled:false,financialReleaseAuthorized:false,payoutAuthorized:false,postingAuthorized:false};
test('rejects no DB and invalid evidence before transaction',async()=>{
 assert.throws(()=>createM6RestrictedEvidenceRecorder(),/RESTRICTED_DB_REQUIRED/);
 let calls=0;const record=createM6RestrictedEvidenceRecorder({db:{$transaction:async()=>{calls++}}});
 await assert.rejects(record({...evidence,payoutAuthorized:true}),/EVIDENCE_REJECTED/);
 assert.equal(calls,0);
});
test('rejects role with ledger write',async()=>{
 let queried=false;
 const db={$transaction:async fn=>fn({$executeRaw:async()=>{},$queryRaw:async()=>{queried=true;return [{role:'storvex_marketplace_m6_live_evidence_writer',superuser:false,bypassrls:false,canlogin:false,ledger_write:true,event_write:false,allowed:true}]}})};
 await assert.rejects(createM6RestrictedEvidenceRecorder({db})(evidence),/ROLE_DENIED/);assert.equal(queried,true);
});
test('rejects missing SQL function permission',async()=>{
 const db={$transaction:async fn=>fn({$executeRaw:async()=>{},$queryRaw:async()=>[{role:'storvex_marketplace_m6_live_evidence_writer',superuser:false,bypassrls:false,canlogin:false,ledger_write:false,event_write:false,allowed:false}]})};
 await assert.rejects(createM6RestrictedEvidenceRecorder({db})(evidence),/ROLE_DENIED/);
});
test('rejects missing durable receipt',async()=>{
 let n=0;const db={$transaction:async fn=>fn({$executeRaw:async()=>{},$queryRaw:async()=>++n===1?[{role:'storvex_marketplace_m6_live_evidence_writer',superuser:false,bypassrls:false,canlogin:false,ledger_write:false,event_write:false,allowed:true}]:[{receipt:null}]})};
 await assert.rejects(createM6RestrictedEvidenceRecorder({db})(evidence),/PERSISTENCE_NOT_CONFIRMED/);
});
test('accepts durable review receipt; no payout or posting',async()=>{
 let n=0;const db={$transaction:async fn=>fn({$executeRaw:async()=>{},$queryRaw:async()=>++n===1?[{role:'storvex_marketplace_m6_live_evidence_writer',superuser:false,bypassrls:false,canlogin:false,ledger_write:false,event_write:false,allowed:true}]:[{receipt:{persisted:true,disposition:'NEW',financialReleaseAuthorized:false,payoutAuthorized:false}}]})};
 const r=await createM6RestrictedEvidenceRecorder({db})(evidence);assert.equal(r.persisted,true);assert.equal(r.payoutAuthorized,false);
});
// Test router by intercepting express dependency, avoiding need for local package install.
const original=Module._load;let route;
Module._load=function(req,parent,isMain){if(req==='express')return {Router:()=>({post:(path,raw,handler)=>{route=handler}}),raw:()=>()=>{}};return original.apply(this,arguments)};
const {createM6LiveWebhookRouter}=require('./marketplaceM6LiveWebhookRouter');Module._load=original;
const env={NODE_ENV:'production',FLUTTERWAVE_LIVE_ENABLED:'true',STORVEX_M6_LIVE_PILOT_ENABLED:'true',STORVEX_M6_LIVE_PILOT_TENANT_ID:evidence.tenantId,STORVEX_M6_LIVE_HTTP_WEBHOOK_READY:'true'};
const response=()=>({statusCode:200,headers:{},set(k,v){this.headers[k]=v;return this},status(n){this.statusCode=n;return this},json(v){this.body=v;return this}});
test('unmounted live HTTP route disabled by default',async()=>{createM6LiveWebhookRouter({env:{...env,STORVEX_M6_LIVE_HTTP_WEBHOOK_READY:'false'}});const r=response();await route({headers:{},body:Buffer.from('{}')},r);assert.equal(r.statusCode,503)});
test('live HTTP route denies missing trusted dependencies',async()=>{createM6LiveWebhookRouter({env});const r=response();await route({headers:{},body:Buffer.from('{}')},r);assert.equal(r.statusCode,503)});
test('live HTTP route denies invalid signature without response leakage',async()=>{createM6LiveWebhookRouter({env:{...env,STORVEX_MARKETPLACE_FLW_LIVE_SECRET:'FLWSECK-live_key_123456',STORVEX_MARKETPLACE_FLW_LIVE_WEBHOOK_HASH:'h'.repeat(40)},loadCommitted:async()=>{},transport:async()=>{},recordEvidence:async()=>{}});const r=response();await route({headers:{},body:Buffer.from('{}')},r);assert.equal(r.statusCode,401);assert.deepEqual(r.body,{error:'WEBHOOK_REJECTED'})});
