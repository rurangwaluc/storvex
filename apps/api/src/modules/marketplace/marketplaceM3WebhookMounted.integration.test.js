"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { createRouter } = require("./marketplaceM3WebhookRouter");
const TEST_ENV = Object.freeze({ NODE_ENV:"development", STORVEX_MARKETPLACE_FLW_SANDBOX:"true", STORVEX_M3_SIGNED_WEBHOOK_QUEUE_ENABLED:"true", FLUTTERWAVE_LIVE_ENABLED:"false", STORVEX_MARKETPLACE_FLW_TEST_WEBHOOK_HASH:"test-secret-for-sandbox-webhooks-only" });
const REF="m3_reference_12345678";
const UUID="00000000-0000-0000-0000-000000000001";
const valid = Buffer.from(JSON.stringify({event:"charge.completed",data:{id:12345,tx_ref:REF,amount:999999,status:"successful"}}));
const attempt = Object.freeze({source:"RESTRICTED_POSTGRES_COMMITTED_ATTEMPT",reference:REF,tenantId:"tenant_1",recordId:"record_1",provider:"FLUTTERWAVE",providerTransactionId:"12345",currency:"RWF",status:"PENDING",tenantOwned:true,stockReserved:true,financialOperationsEnabled:false,payoutAuthorized:false});
async function serve(bootstrap, fn) {
  const app=express();
  // Production order: router BEFORE global JSON parser.
  app.use("/api/marketplace/payments",createRouter({env:TEST_ENV}));
  app.use(express.json());
  bootstrap?.(app);
  const server=app.listen(0,"127.0.0.1");
  try {await new Promise((resolve,reject)=>{if(server.listening)resolve();else {server.once("listening",resolve);server.once("error",reject);}});
    await fn(`http://127.0.0.1:${server.address().port}/api/marketplace/payments/flutterwave/test-webhook`);
  } finally {await new Promise(resolve=>server.close(resolve));}
}
async function send(url,body=valid,headers={"verif-hash":TEST_ENV.STORVEX_MARKETPLACE_FLW_TEST_WEBHOOK_HASH}) {
  const response=await fetch(url,{method:"POST",headers:{"content-type":"application/json",...headers},body});
  return {status:response.status,json:await response.json()};
}
test("unwired route is 503, never acknowledges webhook", async()=>{
  await serve(null,async url=>{assert.equal((await send(url)).status,503);});
});
test("valid raw signed webhook is durably queued, never marks payment posted",async()=>{
  let loads=0,queued=0;
  await serve(app=>{app.locals.storvexM3WebhookHost={loadCommittedAttempt:async (ref,providerId)=>{loads++;assert.equal(ref,REF);assert.equal(providerId,12345);return attempt;},host:{enqueue:async input=>{queued++;assert.equal(input.recordId,"record_1");return {jobId:UUID,state:"PENDING",financialReleaseAuthorized:false};}}};},async url=>{
    const r=await send(url);assert.equal(r.status,202);assert.equal(r.json.paymentVerified,false);assert.equal(loads,1);assert.equal(queued,1);
  });
});
test("wrong signature is rejected before trusted DB access",async()=>{
  let loads=0;
  await serve(app=>{app.locals.storvexM3WebhookHost={loadCommittedAttempt:async()=>{loads++;return attempt;},host:{enqueue:async()=>{throw Error("MUST_NOT_QUEUE")}}};},async url=>{
    assert.equal((await send(url,valid,{"verif-hash":"wrong"})).status,503);assert.equal(loads,0);
  });
});
test("queue failure is never acknowledged",async()=>{
  await serve(app=>{app.locals.storvexM3WebhookHost={loadCommittedAttempt:async()=>attempt,host:{enqueue:async()=>{throw Error("QUEUE_DOWN")}}};},async url=>{
    assert.equal((await send(url)).status,503);
  });
});
test("global JSON parser remains enabled on other routes",async()=>{
  const app=express();app.use("/api/marketplace/payments",createRouter({env:TEST_ENV}));app.use(express.json());app.post("/other",(req,res)=>res.json({parsed:req.body?.hello}));
  const server=app.listen(0,"127.0.0.1");try {await new Promise(resolve=>server.once("listening",resolve));const r=await fetch(`http://127.0.0.1:${server.address().port}/other`,{method:"POST",headers:{"content-type":"application/json"},body:'{"hello":"world"}'});assert.equal((await r.json()).parsed,"world");}finally{await new Promise(resolve=>server.close(resolve));}
});
