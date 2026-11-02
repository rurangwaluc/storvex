'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createQuarantineRecorder}=require('../src/modules/marketplace/marketplaceFlutterwaveEventStore');
const event=Object.freeze({tenantId:'tenant_A',reference:'test_reference_0001',providerTransactionId:42,country:'RW',currency:'RWF',amount:100});
const db=(fn)=>({$queryRawUnsafe:fn});
test('requires a verified restricted execution role and transaction',()=>{
 assert.throws(()=>createQuarantineRecorder({transaction:db(()=>[])}),/DENIED/);
 assert.throws(()=>createQuarantineRecorder({roleVerified:true}),/DENIED/);
});
test('passes only parameterized immutable verified event data to SQL',async()=>{
 let call;
 const rec=createQuarantineRecorder({roleVerified:true,transaction:db(async(...x)=>{call=x;return [{disposition:'NEW'}]})});
 const out=await rec(event);
 assert.equal(out.disposition,'NEW');
 assert.match(call[0],/\$1,\$2,\$3,\$4,\$5,\$6/);
 assert.deepEqual(call.slice(1),['tenant_A','test_reference_0001','42','RW','RWF',100]);
 assert.equal(out.persisted,true);
});
test('duplicate return never implies financial posting',async()=>{
 const rec=createQuarantineRecorder({roleVerified:true,transaction:db(async()=>[{disposition:'DUPLICATE'}])});
 assert.deepEqual(await rec(event),{persisted:true,disposition:'DUPLICATE'});
});
test('spoofed fields and malformed source identity fail before SQL',async()=>{
 let n=0;
 const rec=createQuarantineRecorder({roleVerified:true,transaction:db(async()=>{n++;return [{disposition:'NEW'}]})});
 for(const bad of [{...event,paid:true},{...event,amount:1.2},{...event,tenantId:'other;DROP TABLE X'},{...event,providerTransactionId:'42'},{...event,reference:'x'}]) await assert.rejects(rec(bad),/DENIED/);
 assert.equal(n,0);
});
test('database errors and unexpected results fail closed',async()=>{
 for(const fn of [async()=>{throw Error('DB connection')},async()=>[],async()=>[{disposition:'PAID'}],async()=>[{disposition:'NEW'},{disposition:'NEW'}]]){
  const rec=createQuarantineRecorder({roleVerified:true,transaction:db(fn)});
  await assert.rejects(rec(event),/DENIED/);
 }
});
test('SQL review requires RLS, uniqueness and grants no execution',()=>{
 const sql=fs.readFileSync(path.join(__dirname,'../src/modules/marketplace/marketplaceFlutterwaveEventStoreReview.sql'),'utf8');
 assert.match(sql,/FORCE ROW LEVEL SECURITY/);assert.match(sql,/REVOKE ALL/);assert.match(sql,/UNIQUE \("providerTransactionId"\)/);assert.doesNotMatch(sql.split('\n').filter(x=>!x.trim().startsWith('--')).join('\n'),/\bGRANT\b/i);
});
