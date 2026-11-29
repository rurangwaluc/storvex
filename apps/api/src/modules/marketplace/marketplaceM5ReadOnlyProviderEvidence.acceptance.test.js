'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { verifyRefundReadOnly, verifyChargebackReadOnly } = require('./marketplaceBE09FlutterwaveEvidence');
const secretKey = 'FLWSECK_TEST-fictional-for-unit-tests-only';
const refundExpected = Object.freeze({tenantId:'tenant1',transactionId:'transaction1',providerTransactionId:'10621165',providerRecordId:'987654',amount:'12500',currency:'RWF',provider:'FLUTTERWAVE',flwRef:'test-ref'});
const refund = Object.freeze({id:987654,transaction_id:10621165,amount_refunded:12500,currency:'RWF',flw_ref:'test-ref',status:'completed-momo'});
const chargeExpected = Object.freeze({...refundExpected,providerRecordId:'11111',amount:'8000'});
const charge = Object.freeze({id:11111,transaction_id:10621165,amount:8000,currency:'RWF',flw_ref:'test-ref',status:'won'});
function transport(data, calls) { return async request => { calls.push(request); return {status:'success',data}; }; }
test('refund final read returns review-only evidence, never posting authority',async()=>{
 const calls=[];
 const result=await verifyRefundReadOnly({expected:refundExpected,secretKey,transport:transport(refund,calls)});
 assert.equal(result.source,'FLUTTERWAVE_AUTHENTICATED_READ');assert.equal(result.postingAuthorized,false);
 assert.equal(result.amount,'12500');assert.equal(calls.length,1);assert.equal(calls[0].method,'GET');
 assert.match(calls[0].url,/\/v3\/refunds\/987654$/);
});
for(const [name,patch] of [
 ['incorrect transaction',{transaction_id:999}],['incorrect refund ID',{id:987655}],
 ['incorrect amount',{amount_refunded:12501}],['incorrect currency',{currency:'USD'}],
 ['incorrect reference',{flw_ref:'other'}],['not-final status',{status:'completed'}],
]) test('refund rejects '+name,async()=>{
 await assert.rejects(verifyRefundReadOnly({expected:refundExpected,secretKey,transport:transport({...refund,...patch},[])}));
});
test('refund rejects untrusted provider response envelope',async()=>{
 await assert.rejects(verifyRefundReadOnly({expected:refundExpected,secretKey,transport:async()=>({status:'error',data:refund})}));
});
test('refund rejects invalid currency expectation before contacting provider',async()=>{
 let called=false;
 await assert.rejects(verifyRefundReadOnly({expected:{...refundExpected,currency:'USD'},secretKey,transport:async()=>{called=true;}}));
 assert.equal(called,false);
});
test('chargeback final read is review-only and read-only transport',async()=>{
 const calls=[];
 const result=await verifyChargebackReadOnly({expected:chargeExpected,secretKey,transport:transport([charge],calls)});
 assert.equal(result.postingAuthorized,false);assert.equal(result.reviewRequired,true);
 assert.equal(calls.length,1);assert.equal(calls[0].method,'GET');
});
for(const [name,records] of [
 ['duplicate provider records',[charge,charge]],['missing provider record',[]],
 ['not-final status',[{...charge,status:'pending'}]],
 ['incorrect transaction',[{...charge,transaction_id:5}]],
]) test('chargeback rejects '+name,async()=>{
 await assert.rejects(verifyChargebackReadOnly({expected:chargeExpected,secretKey,transport:transport(records,[])}));
});
