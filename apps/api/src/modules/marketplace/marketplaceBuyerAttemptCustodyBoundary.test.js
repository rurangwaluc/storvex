'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {reserveBuyerAttemptReview}=require('./marketplaceBuyerAttemptCustodyBoundary');
const input=()=>({buyerId:'buyer1',sessionId:'session1',orderId:'order1',idempotencyKey:'retry-key-1234567',hmacSecret:'x'.repeat(64),restrictedDb:{roleVerified:true,canPostFinancials:false,canTransfer:false}});
const record=p=>({custody:{intentId:p.params[0],attemptId:p.params[1],reference:p.params[2],buyerId:p.params[3],orderId:p.params[5],tenantId:'tenant1',amount:'125000',currency:'RWF',provider:'FLUTTERWAVE',status:'PENDING',intentStatus:'PROCESSING',countryCode:'RW',authority:'RESTRICTED_POSTGRES_BUYER_CHECKOUT',durable:true,buyerAuthorized:true,sessionRevalidatedUnderLock:true,policySnapshotApproved:true,stockReserved:true,financialOperationsEnabled:false,collectionMode:'PLATFORM_COLLECTED',split:null,subaccounts:null,customer:{email:'test@example.invalid'},checkoutAuthorized:true,paymentVerified:false,ledgerPosted:false,postingAuthorized:false,releaseAuthorized:false,payoutAuthorized:false}});
test('restricted query uses parameter bindings and returns no money authority',async()=>{
 const calls=[];const v=await reserveBuyerAttemptReview({...input(),runRestricted:async(db,p)=>{calls.push(p);return [record(p)];}});
 assert.equal(v.amount,'125000');assert.equal(v.checkoutAuthorized,true);assert.equal(v.postingAuthorized,false);
 assert.equal(calls.length,1);assert.equal(calls[0].params.length,7);
});
test('same key produces same intent attempt and reference',async()=>{
 const seen=[];const x={...input(),runRestricted:async(db,p)=>{seen.push(p.params.slice(0,3));return [record(p)]}};
 await reserveBuyerAttemptReview(x);await reserveBuyerAttemptReview(x);assert.deepEqual(seen[0],seen[1]);
});
test('different retry key produces a different reference',async()=>{
 const seen=[];const runRestricted=async(db,p)=>{seen.push(p.params[2]);return [record(p)]};
 await reserveBuyerAttemptReview({...input(),runRestricted});
 await reserveBuyerAttemptReview({...input(),idempotencyKey:'retry-key-7654321',runRestricted});
 assert.notEqual(seen[0],seen[1]);
});
for(const [name,edit] of [
 ['missing restricted role',x=>{delete x.restrictedDb}],
 ['posting role',x=>{x.restrictedDb.canPostFinancials=true}],
 ['transfer role',x=>{x.restrictedDb.canTransfer=true}],
 ['missing secret',x=>{x.hmacSecret='short'}],
 ['malformed key',x=>{x.idempotencyKey='x'}],
 ['no executor',x=>{}],
]) test(name+' denied before database',async()=>{const x=input();edit(x);await assert.rejects(reserveBuyerAttemptReview({...x,...(name==='no executor'?{}:{runRestricted:async()=>{throw Error('DB MUST NOT RUN')}})}),/CUSTODY_UNAVAILABLE/)});
test('cross tenant/buyer mismatched result rejected',async()=>{
 await assert.rejects(reserveBuyerAttemptReview({...input(),runRestricted:async(db,p)=>[{custody:{...record(p).custody,buyerId:'another'}}]}),/CUSTODY_UNAVAILABLE/);
});
test('missing checkout authority rejected',async()=>{
 await assert.rejects(reserveBuyerAttemptReview({...input(),runRestricted:async(db,p)=>[{custody:{...record(p).custody,checkoutAuthorized:false}}]}),/CUSTODY_UNAVAILABLE/);
});
test('executor error never claims success',async()=>{
 await assert.rejects(reserveBuyerAttemptReview({...input(),runRestricted:async()=>{throw Error('permission denied')}}),/CUSTODY_UNAVAILABLE/);
});
