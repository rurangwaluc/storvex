"use strict";
const test=require("node:test"); const assert=require("node:assert/strict");
const {createSandboxCheckout,inspectSandboxTransaction}=require("../src/modules/marketplace/marketplaceFlutterwaveSandboxAdapter");
const env={NODE_ENV:"development",STORVEX_MARKETPLACE_FLW_SANDBOX:"true",FLUTTERWAVE_LIVE_ENABLED:"false",STORVEX_MARKETPLACE_FLW_TEST_SECRET:"FLWSECK_TEST-fake_not_real"};
const intent={tenantId:"tenantA",provider:"FLUTTERWAVE",status:"PENDING",reference:"storvex_sandbox_12345",currency:"RWF",amount:1200,collectionMode:"PLATFORM_COLLECTED"};
const context={tenantId:"tenantA",serverAuthorized:true,reviewOnly:true,financialOperationsEnabled:false};
const args={intent,context,customer:{email:"test@example.com"},redirectUrl:"https://storvex.rw/marketplace/payment/return",env};
const ok=async()=>({ok:true,json:async()=>({status:"success",data:{link:"https://checkout-v2.dev-flutterwave.com/pay/abc"}})});
test("sandbox disabled by default and without dedicated test secret",async()=>{await assert.rejects(createSandboxCheckout({...args,env:{...env,STORVEX_MARKETPLACE_FLW_SANDBOX:"false"},transport:ok}));await assert.rejects(createSandboxCheckout({...args,env:{...env,STORVEX_MARKETPLACE_FLW_TEST_SECRET:"FLWSECK-LIVE"},transport:ok}));});
test("never allows live flags or non-development runtime",async()=>{for (const e of [{...env,FLUTTERWAVE_LIVE_ENABLED:"true"},{...env,NODE_ENV:"production"}]) await assert.rejects(createSandboxCheckout({...args,env:e,transport:ok}));});
test("sends only server RWF amount and never splits",async()=>{let calls=0;const result=await createSandboxCheckout({...args,transport:async(url,options)=>{calls++;assert.equal(url,"https://api.flutterwave.com/v3/payments");const body=JSON.parse(options.body);assert.deepEqual(Object.keys(body).sort(),["amount","currency","customer","customizations","payment_options","redirect_url","tx_ref"].sort());assert.equal(body.amount,1200);assert.equal(body.currency,"RWF");assert.equal(body.payment_options,"mobilemoneyrwanda");return ok();}});assert.equal(calls,1);assert.equal(result.verified,false);assert.equal(result.status,"PENDING");});
test("rejects cross tenant and untrusted authorization before transport",async()=>{let n=0;for(const x of [{...args,context:{...context,tenantId:"tenantB"}},{...args,context:{...context,serverAuthorized:false}},{...args,context:{...context,financialOperationsEnabled:true}}])await assert.rejects(createSandboxCheckout({...x,transport:async()=>{n++;return ok()}}));assert.equal(n,0);});
test("rejects client-controlled splits, non-RWF and invalid gross",async()=>{for(const v of [{...intent,subaccounts:[{id:"RS_HACK"}]},{...intent,currency:"USD"},{...intent,amount:1.4},{...intent,collectionMode:"SELLER_COLLECTED"}])await assert.rejects(createSandboxCheckout({...args,intent:v,transport:ok}));});
test("rejects redirect manipulation and provider URL injection",async()=>{for(const redirectUrl of ["http://storvex.rw/marketplace/payment/return","https://evil.com/marketplace/payment/return","https://storvex.rw/marketplace/payment/return?next=evil"])await assert.rejects(createSandboxCheckout({...args,redirectUrl,transport:ok}));await assert.rejects(createSandboxCheckout({...args,transport:async()=>({ok:true,json:async()=>({status:"success",data:{link:"https://evil.com"}})})}));});
test("accepts Flutterwave current exact hosted checkout origin",async()=>{const link="https://checkout.flutterwave.com/v3/hosted/pay/flwlnk-test";const result=await createSandboxCheckout({...args,transport:async()=>({ok:true,json:async()=>({status:"success",data:{link}})})});assert.equal(result.checkoutUrl,link);});

test("accepts genuine TEST v2 hosted checkout path",async()=>{
 const link="https://checkout-v2.dev-flutterwave.com/v3/hosted/pay/flwlnk-test";
 const result=await createSandboxCheckout({...args,transport:async()=>({
  ok:true,json:async()=>({status:"success",data:{link}})
 })});
 assert.equal(result.checkoutUrl,link);
});

test("rejects unsafe TEST v2 hosted checkout URLs",async()=>{
 for(const link of [
  "https://checkout-v2.dev-flutterwave.com/v3/hosted/pay/",
  "https://checkout-v2.dev-flutterwave.com/v3/hosted/pay/token/extra",
  "https://checkout-v2.dev-flutterwave.com/v3/hosted/pay/token?next=evil",
  "https://checkout-v2.dev-flutterwave.com/v3/hosted/pay/token#fragment",
  "https://checkout-v2.dev-flutterwave.com.evil.example/v3/hosted/pay/token"
 ]) {
  await assert.rejects(createSandboxCheckout({...args,transport:async()=>({
   ok:true,json:async()=>({status:"success",data:{link}})
  })}));
 }
});
test("rejects Flutterwave checkout lookalike origin",async()=>{await assert.rejects(createSandboxCheckout({...args,transport:async()=>({ok:true,json:async()=>({status:"success",data:{link:"https://checkout.flutterwave.com.evil.example/v3/hosted/pay-test"}})})}));});
test("verification inspection cannot authorize payment or ledger credit",async()=>{const v=await inspectSandboxTransaction({id:123,env,transport:async(url)=>{assert.equal(url,"https://api.flutterwave.com/v3/transactions/123/verify");return{ok:true,json:async()=>({data:{status:"successful"}})}}});assert.equal(v.finalized,false);assert.equal(v.credited,false);});
test("no implicit network connection",async()=>{await assert.rejects(createSandboxCheckout(args));await assert.rejects(inspectSandboxTransaction({id:123,env}));});
