"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const {createM3WebhookHostBridge}=require("./marketplaceM3WebhookHostBridge");
const valid=()=>({kind:"PAYMENT",tenantId:"tenant_1",recordId:"payment_1",reference:"ref_123456789012",transactionId:1234});
test("authenticated attempt maps to exact WEB-05 producer contract",async()=>{
  let got;const h=createM3WebhookHostBridge({producer:{enqueue:async x=>(got=x,{jobId:"00000000-0000-0000-0000-000000000001",state:"PENDING",financialReleaseAuthorized:false})}});
  const result=await h.enqueue(valid());assert.deepEqual(got,{kind:"PAYMENT",tenantId:"tenant_1",recordId:"payment_1"});assert.equal(result.state,"PENDING");
});
test("no producer fails closed",()=>assert.throws(()=>createM3WebhookHostBridge({}),/M3_WEBHOOK_PRODUCER_REQUIRED/));
test("webhook payload cannot inject amount or tenant override",async()=>{
  let called=0;const h=createM3WebhookHostBridge({producer:{enqueue:async()=>{called++}}});
  for(const x of [{...valid(),amount:1},{...valid(),tenantId:"../bad"},{...valid(),recordId:""},{...valid(),transactionId:"123"},{...valid(),kind:"TRANSFER"}])
    await assert.rejects(h.enqueue(x));assert.equal(called,0);
});
test("queue exception is never acknowledged as success",async()=>{
  const h=createM3WebhookHostBridge({producer:{enqueue:async()=>{throw Error("DB_REJECTED")}}});
  await assert.rejects(h.enqueue(valid()),/DB_REJECTED/);
});
