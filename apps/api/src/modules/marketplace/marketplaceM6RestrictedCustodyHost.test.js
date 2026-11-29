'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createM6RestrictedCustodyHost,attachM6RestrictedCustodyHost}=require('./marketplaceM6RestrictedCustodyHost');
const env={NODE_ENV:'test',STORVEX_M6_CUSTODY_BRIDGE_REVIEW_ENABLED:'true',STORVEX_M6_BUYER_HTTP_REVIEW_ENABLED:'true',STORVEX_M6_REFERENCE_HMAC_KEY:'k'.repeat(48),FLUTTERWAVE_LIVE_ENABLED:'false',STORVEX_M6_LIVE_PILOT_ENABLED:'false'};
const ref='svx_live_'+'a'.repeat(40);
function fixture({badProof=false,badReceipt=false}={}){
 let writerCalls=0,readerCalls=0,queryCalls=0;
 const writerDb={$transaction:async()=>{writerCalls++;}};
 const readerDb={$transaction:async fn=>{readerCalls++;return fn({$executeRaw:async()=>1,$queryRaw:async q=>{
  queryCalls++;return String(q[0]).includes('current_user::text')?[{role:'storvex_marketplace_m6_live_custody_reader',superuser:false,bypassrls:false,canlogin:false,can_execute:!badProof,direct_payment_write:false,direct_ledger_write:false}]:[{reservation:{source:badReceipt?'WRONG':'RESTRICTED_POSTGRES_COMMITTED_CUSTODY',reference:ref}}]}})}};
 return {writerDb,readerDb,writerCalls:()=>writerCalls,readerCalls:()=>readerCalls,queryCalls:()=>queryCalls};
}
function opts(f=fixture()){return {env,writerDb:f.writerDb,readerDb:f.readerDb,origin:'http://localhost:3002'}}
test('default disabled before DB work',()=>{const f=fixture();assert.throws(()=>createM6RestrictedCustodyHost({...opts(f),env:{...env,STORVEX_M6_BUYER_HTTP_REVIEW_ENABLED:'false'}}));assert.equal(f.readerCalls(),0)});
test('LIVE disabled before DB work',()=>{const f=fixture();assert.throws(()=>createM6RestrictedCustodyHost({...opts(f),env:{...env,FLUTTERWAVE_LIVE_ENABLED:'true'}}));assert.equal(f.readerCalls(),0)});
test('production disabled',()=>assert.throws(()=>createM6RestrictedCustodyHost({...opts(),env:{...env,NODE_ENV:'production'}})));
test('separate reader and writer required',()=>{const f=fixture();assert.throws(()=>createM6RestrictedCustodyHost({...opts(f),readerDb:f.writerDb}))});
test('strict origin required',()=>assert.throws(()=>createM6RestrictedCustodyHost({...opts(),origin:'http://localhost:3002/other'})));
test('configured host uses independently restricted reader and never writer',async()=>{const f=fixture();const host=createM6RestrictedCustodyHost(opts(f));assert.equal((await host.loadCommitted(ref)).reference,ref);assert.equal(f.readerCalls(),1);assert.equal(f.writerCalls(),0);assert.equal(f.queryCalls(),2)});
test('invalid reference denied before DB',async()=>{const f=fixture();await assert.rejects(createM6RestrictedCustodyHost(opts(f)).loadCommitted('bad'));assert.equal(f.readerCalls(),0)});
test('overprivileged reader role denied',async()=>{const f=fixture({badProof:true});await assert.rejects(createM6RestrictedCustodyHost(opts(f)).loadCommitted(ref));assert.equal(f.queryCalls(),1)});
test('untrusted reader result denied',async()=>{const f=fixture({badReceipt:true});await assert.rejects(createM6RestrictedCustodyHost(opts(f)).loadCommitted(ref))});
test('host attaches exactly once without replacement',()=>{const f=fixture();const app={locals:{}};const host=attachM6RestrictedCustodyHost(app,opts(f));assert.equal(app.locals.storvexM6CustodyReview,host);assert.throws(()=>attachM6RestrictedCustodyHost(app,opts(f)))});
