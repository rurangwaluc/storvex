'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {runTrustedVerification}=require('../src/modules/marketplace/marketplaceBE09TrustedVerificationWorker');
test('disabled by default without touching DB',async()=>{
 let called=false;await assert.rejects(runTrustedVerification({db:{query:async()=>{called=true;}}}));assert.equal(called,false);
});
test('rejects mismatched provider transaction from DB before transport',async()=>{
 let network=false;
 const expected={tenantId:'t',transactionId:'tx',providerTransactionId:'123',amount:'200',kind:'REFUND'};
 const db={query:async()=>({rows:[{provider:'FLUTTERWAVE',currency:'RWF',amount:'300',providerTransactionId:'456'}]})};
 await assert.rejects(runTrustedVerification({db,expected,enabled:true,transport:()=>{network=true;}}));assert.equal(network,false);
});
test('rejects amount exceeding real payment before transport',async()=>{
 const expected={tenantId:'t',transactionId:'tx',providerTransactionId:'123',amount:'400',kind:'REFUND'};
 const db={query:async()=>({rows:[{provider:'FLUTTERWAVE',currency:'RWF',amount:'300',providerTransactionId:'123'}]})};
 await assert.rejects(runTrustedVerification({db,expected,enabled:true}));
});
