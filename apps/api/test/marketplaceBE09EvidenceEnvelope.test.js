"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {prepare}=require("../src/modules/marketplace/marketplaceBE09EvidenceEnvelope.js");
const expected={evidenceId:"ev_1",tenantId:"tenant_1",transactionId:"tx_1",providerTransactionId:"123",providerRecordId:"456",provider:"FLUTTERWAVE",currency:"RWF",amount:"2500"};
const secretKey="FLWSECK_TEST-SANDBOXDEMOKEY-X";
const result={status:"success",data:{id:456,TransactionId:123,AmountRefunded:2500,status:"completed-bank-transfer",currency:"RWF"}};
test("captured evidence is immutable and cannot authorize posting",async()=>{
 const record=await prepare({kind:"REFUND",expected,secretKey,transport:async x=>{assert.equal(x.method,"GET");return result;},now:()=>"2026-11-02T12:00:00.000Z"});
 assert.equal(record.postingAuthorized,false);
 assert.equal(record.amount,"2500");
 assert.equal(record.payloadSha256.length,64);
 assert.ok(Object.isFrozen(record));
});
test("caller cannot supply provider response",async()=>{
 await assert.rejects(prepare({kind:"REFUND",expected,secretKey,transport:async()=>result,providerResponse:result}),/BE09_CALLER_PROVIDER_RESPONSE_REJECTED/);
});
test("pending provider responses cannot enter custody",async()=>{
 await assert.rejects(prepare({kind:"REFUND",expected,secretKey,transport:async()=>({status:"success",data:{...result.data,status:"pending"}})}),/BE09_REFUND_NOT_FINAL/);
});
test("incorrect transaction amount cannot enter custody",async()=>{
 await assert.rejects(prepare({kind:"REFUND",expected,secretKey,transport:async()=>({status:"success",data:{...result.data,AmountRefunded:2000}})}),/BE09_AMOUNT_MISMATCH/);
});
