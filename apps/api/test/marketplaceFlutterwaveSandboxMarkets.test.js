"use strict";
const test=require("node:test"), assert=require("node:assert/strict");
const {createSandboxCheckout,MARKETS}=require("../src/modules/marketplace/marketplaceFlutterwaveSandboxAdapter");
const env={NODE_ENV:"development",STORVEX_MARKETPLACE_FLW_SANDBOX:"true",FLUTTERWAVE_LIVE_ENABLED:"false",STORVEX_MARKETPLACE_FLW_TEST_SECRET:"FLWSECK_TEST-fixture_only",STORVEX_MARKETPLACE_FLW_SANDBOX_MARKETS:"RW,UG,KE,TZ,GH,NG"};
const ref="storvex_multimarket_123";
const customer={email:"test@example.com"}, redirectUrl="https://storvex.rw/marketplace/payment/return";
const response={ok:true,json:async()=>({status:"success",data:{link:"https://checkout-v2.dev-flutterwave.com/pay/abc"}})};
function params(country,currency){return {intent:{tenantId:"tenantA",country,currency,provider:"FLUTTERWAVE",status:"PENDING",reference:ref,amount:1200,collectionMode:"PLATFORM_COLLECTED"},context:{tenantId:"tenantA",country,serverAuthorized:true,reviewOnly:true,financialOperationsEnabled:false},customer,redirectUrl,env};}
test("all six supported market and currency pairs create correctly scoped sandbox requests",async()=>{
  for(const [country, market] of Object.entries(MARKETS)) {
    let count=0;
    const r=await createSandboxCheckout({...params(country,market.currency),transport:async(_,opts)=>{
      count++;const body=JSON.parse(opts.body);assert.equal(body.currency,market.currency);assert.equal(body.payment_options,market.paymentOptions);assert.equal(body.amount,1200);assert.equal(body.subaccounts,undefined);return response;
    }});
    assert.equal(count,1);assert.equal(r.verified,false);assert.equal(r.status,"PENDING");
  }
});
test("new country cannot be used without operator enablement",async()=>{
  let calls=0;
  await assert.rejects(createSandboxCheckout({...params("KE","KES"),env:{...env,STORVEX_MARKETPLACE_FLW_SANDBOX_MARKETS:"RW"},transport:async()=>{calls++;return response;}}));
  assert.equal(calls,0);
});
test("currency and country mismatch and unsupported market fail before transport",async()=>{
  let calls=0;for(const [country,currency] of [["KE","RWF"],["UG","KES"],["ZZ","USD"]]){
    await assert.rejects(createSandboxCheckout({...params(country,currency),transport:async()=>{calls++;return response;}}));
  } assert.equal(calls,0);
});
test("server-established country must match persisted order country",async()=>{
  let calls=0; const a=params("UG","UGX");a.context.country="KE";
  await assert.rejects(createSandboxCheckout({...a,transport:async()=>{calls++;return response;}}));assert.equal(calls,0);
});
test("client cannot add split or override provider financial rules",async()=>{
  for(const field of ["subaccounts","split"]){const a=params("KE","KES");a.intent[field]=[{id:"bad"}];await assert.rejects(createSandboxCheckout({...a,transport:async()=>response}));}
});
test("Rwanda historical snapshots retain backward compatibility without widening others",async()=>{
  const a=params("RW","RWF");delete a.intent.country;delete a.context.country;
  await createSandboxCheckout({...a,env:{...env,STORVEX_MARKETPLACE_FLW_SANDBOX_MARKETS:"RW"},transport:async(_,opts)=>{assert.equal(JSON.parse(opts.body).currency,"RWF");return response;}});
  const b=params("UG","UGX");delete b.intent.country;await assert.rejects(createSandboxCheckout({...b,transport:async()=>response}));
});
