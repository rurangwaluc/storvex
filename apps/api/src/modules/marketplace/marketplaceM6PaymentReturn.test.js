
"use strict";

const {test}=require("node:test");
const assert=require("node:assert/strict");

const {verifySandboxBuyerReturn}=
 require("./marketplaceFlutterwaveSandboxAdapter");

const {createHandler}=
 require("./marketplaceM6PaymentReturn");

const reference="svx_test_"+"a".repeat(56);

const env={
 NODE_ENV:"development",
 STORVEX_M6_SANDBOX_PLAN_ENABLED:"true",
 STORVEX_M6_PAYMENT_RETURN_ENABLED:"true",
 STORVEX_MARKETPLACE_FLW_SANDBOX:"true",
 STORVEX_MARKETPLACE_FLW_TEST_SECRET:"FLWSECK_TEST-mock",
 FLUTTERWAVE_LIVE_ENABLED:"false",
 STORVEX_MARKETPLACE_FLW_LIVE_ENABLED:"false",
 STORVEX_M6_LIVE_PILOT_ENABLED:"false"
};

const expected={reference,amount:"125000",currency:"RWF"};

const provider=overrides=>async(url,options)=>{

 assert.equal(options.method,"GET");
 assert.equal(url,
 "https://api.flutterwave.com/v3/transactions/123/verify");

 return {
  ok:true,
  json:async()=>({
   status:"success",
   data:{
    id:123,tx_ref:reference,amount:125000,
    currency:"RWF",status:"successful",
    payment_type:"card",...overrides
   }
  })
 };
};

test("exact provider payment verified without posting",async()=>{

 const r=await verifySandboxBuyerReturn({
  id:123,expected,env,transport:provider({})
 });

 assert.equal(r.providerVerified,true);
 assert.equal(r.paymentRecorded,false);
 assert.equal(r.payoutAuthorized,false);
});

for(const [field,value] of [
 ["id",124],["amount",125001],
 ["currency","USD"],["tx_ref","wrong"]
]){
 test("rejects mismatch "+field,async()=>{

  await assert.rejects(
   verifySandboxBuyerReturn({
    id:123,expected,env,
    transport:provider({[field]:value})
   })
  );
 });
}

for(const status of ["pending","failed","cancelled"]){

 test(status+" cannot authorize success",async()=>{

  const r=await verifySandboxBuyerReturn({
   id:123,expected,env,
   transport:provider({status})
  });

  assert.equal(r.providerVerified,false);
 });
}

test("LIVE mode denied",async()=>{

 await assert.rejects(
  verifySandboxBuyerReturn({
   id:123,expected,
   env:{...env,FLUTTERWAVE_LIVE_ENABLED:"true"},
   transport:async()=>assert.fail("Provider called")
  })
 );
});

function request(){

 return {
  app:{locals:{storvexM6BrowserPurchase:true}},
  marketplaceCustomer:{id:"buyer"},
  marketplaceCustomerSession:{
   id:"session",customerId:"buyer",
   isRevoked:false,
   expiresAt:new Date(Date.now()+60000).toISOString()
  },
  body:{reference,transactionId:"123"}
 };
}

async function call(req,options){

 let status=200;

 await createHandler({env,...options})(req,{
  set(){},
  status(n){status=n;return this;},
  json(){}
 });

 return status;
}

test("unowned payment denied",async()=>{

 assert.equal(await call(request(),{
  load:async()=>null,
  verify:async()=>assert.fail("Provider called")
 }),404);
});

test("unauthenticated buyer denied",async()=>{

 const req=request();
 delete req.marketplaceCustomer;

 assert.equal(await call(req,{
  load:async()=>assert.fail("Database called")
 }),401);
});

test("browser cannot declare successful payment",async()=>{

 const req=request();
 req.body.status="successful";

 assert.equal(await call(req,{
  load:async()=>assert.fail("Database called")
 }),400);
});
