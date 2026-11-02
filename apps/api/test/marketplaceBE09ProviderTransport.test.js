'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {createReadOnlyTransport}=require('../src/modules/marketplace/marketplaceBE09ProviderTransport');
test('rejects unsafe network destinations before request', async()=>{
 const fn=createReadOnlyTransport();
 for(const url of ['https://api.flutterwave.com.evil/v3/refunds/1','http://api.flutterwave.com/v3/refunds/1','https://api.flutterwave.com/v3/transactions/1/refund','https://api.flutterwave.com/v3/chargebacks?currency=RWF']){
  await assert.rejects(fn({method:'GET',url,headers:{Authorization:'Bearer FLWSECK_TEST_TEST'}}));
 }
});
test('rejects outgoing mutation and missing auth',async()=>{
 const fn=createReadOnlyTransport();
 await assert.rejects(fn({method:'POST',url:'https://api.flutterwave.com/v3/refunds/1'}));
 await assert.rejects(fn({method:'GET',url:'https://api.flutterwave.com/v3/refunds/1',headers:{}}));
});
test('rejects unsafe size and timeout',()=>{
 assert.throws(()=>createReadOnlyTransport({timeoutMs:999}));
 assert.throws(()=>createReadOnlyTransport({maxBytes:10000000}));
});
