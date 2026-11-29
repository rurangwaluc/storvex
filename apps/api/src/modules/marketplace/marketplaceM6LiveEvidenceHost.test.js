"use strict";
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createM6LiveEvidenceHost}=require('./marketplaceM6LiveEvidenceHost');
const env={NODE_ENV:'production',STORVEX_M6_LIVE_PILOT_ENABLED:'true',
  FLUTTERWAVE_LIVE_ENABLED:'true',STORVEX_MARKETPLACE_FLW_SANDBOX:'false',
  STORVEX_M6_LIVE_HTTP_WEBHOOK_READY:'true',
  STORVEX_M6_LIVE_PILOT_TENANT_ID:'27f6b58b-6b89-4aa4-a68e-fa7b21bec8de'};
function context(){const recorderDb={$transaction:async ()=>{throw Error('NO_DB_CALL_EXPECTED')}};
 const readerDb={};return {env,recorderDb,readerDb,loadCommitted:async()=>null,
 transport:async()=>{throw Error('NO_PROVIDER_CALL_EXPECTED')}};}
test('host builds protected unmounted router, no DB/provider work',()=>{
 const x=createM6LiveEvidenceHost(context());
 assert.equal(typeof x.recordEvidence,'function');assert.equal(typeof x.router,'function');
});
for(const [name,override] of [
 ['disabled pilot',{STORVEX_M6_LIVE_PILOT_ENABLED:'false'}],
 ['development mode',{NODE_ENV:'development'}],
 ['sandbox mixed with live',{STORVEX_MARKETPLACE_FLW_SANDBOX:'true'}],
 ['webhook not ready',{STORVEX_M6_LIVE_HTTP_WEBHOOK_READY:'false'}],
 ['bad tenant',{STORVEX_M6_LIVE_PILOT_TENANT_ID:'invalid'}],
])test(name+' denied',()=>assert.throws(()=>createM6LiveEvidenceHost({...context(),env:{...env,...override}}),/M6_LIVE_HOST_DISABLED/));
test('missing recorder connection denied',()=>assert.throws(()=>createM6LiveEvidenceHost({...context(),recorderDb:null}),/M6_LIVE_HOST_DEPENDENCIES_REQUIRED/));
test('shared reader/writer connection denied',()=>{const x=context();x.readerDb=x.recorderDb;assert.throws(()=>createM6LiveEvidenceHost(x),/M6_LIVE_HOST_DEPENDENCIES_REQUIRED/)});
test('missing committed-custody loader denied',()=>assert.throws(()=>createM6LiveEvidenceHost({...context(),loadCommitted:null}),/M6_LIVE_HOST_DEPENDENCIES_REQUIRED/));
test('missing transport denied',()=>assert.throws(()=>createM6LiveEvidenceHost({...context(),transport:null}),/M6_LIVE_HOST_DEPENDENCIES_REQUIRED/));
