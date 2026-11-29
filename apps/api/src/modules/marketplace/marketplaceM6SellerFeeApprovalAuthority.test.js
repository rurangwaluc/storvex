"use strict";

const {test}=require("node:test");
const assert=require("node:assert/strict");
const {createAuthority}=require("./marketplaceM6SellerFeeApprovalAuthority");

const base={
 NODE_ENV:"development",
 STORVEX_M6_SELLER_FEE_APPROVAL_TEST_ENABLED:"true",
 STORVEX_MARKETPLACE_FLW_SANDBOX:"true",
 FLUTTERWAVE_LIVE_ENABLED:"false",
 STORVEX_MARKETPLACE_FLW_LIVE_ENABLED:"false",
 STORVEX_M6_LIVE_PILOT_ENABLED:"false",
 DATABASE_URL:"postgresql://test@localhost/storvex_m6_genuine_test_20261125_273de3"
};

function run({
 env={},
 user={id:"owner1",role:"PLATFORM_OWNER",isActive:true},
 token="test-token",
 verified={platformUserId:"owner1",credentialVersion:"RS256"},
 unavailable=false,
 invalid=false
}={}){

 let outcome=null;

 const res={
  set(){return this;},
  status(n){outcome={status:n};return this;},
  json(body){outcome.body=body;return this;}
 };

 const gate=createAuthority({
  env:{...base,...env},
  getState:()=>unavailable?{}:{
   verifier:{
    verify(){
     if(invalid)throw Error("INVALID");
     return verified;
    }
   }
  }
 });

 gate({
  platformUser:user,
  headers:{authorization:token?"Bearer "+token:""}
 },res,()=>{outcome={allowed:true};});

 return outcome;
}

test("allows verified RS256 platform owner",()=>{
 assert.equal(run().allowed,true);
});

test("rejects legacy HS256",()=>{
 assert.equal(run({
  verified:{
   platformUserId:"owner1",
   credentialVersion:"LEGACY_HS256"
  }
 }).status,403);
});

test("rejects different token identity",()=>{
 assert.equal(run({
  verified:{platformUserId:"other",credentialVersion:"RS256"}
 }).status,403);
});

test("rejects non-owner",()=>{
 assert.equal(run({
  user:{id:"owner1",role:"PLATFORM_ADMIN",isActive:true}
 }).status,403);
});

test("rejects inactive owner",()=>{
 assert.equal(run({
  user:{id:"owner1",role:"PLATFORM_OWNER",isActive:false}
 }).status,403);
});

test("rejects missing token",()=>{
 assert.equal(run({token:""}).status,401);
});

test("rejects invalid token",()=>{
 assert.equal(run({invalid:true}).status,401);
});

test("rejects missing trusted verifier",()=>{
 assert.equal(run({unavailable:true}).status,503);
});

test("rejects production",()=>{
 assert.equal(run({
  env:{NODE_ENV:"production"}
 }).status,503);
});

for(const key of [
 "FLUTTERWAVE_LIVE_ENABLED",
 "STORVEX_MARKETPLACE_FLW_LIVE_ENABLED",
 "STORVEX_M6_LIVE_PILOT_ENABLED"
]){
 test("rejects "+key,()=>{
  assert.equal(run({env:{[key]:"true"}}).status,503);
 });
}

test("rejects working database",()=>{
 assert.equal(run({
  env:{
   DATABASE_URL:"postgresql://test@localhost/storvex_local"
  }
 }).status,503);
});

test("rejects remote database",()=>{
 assert.equal(run({
  env:{
   DATABASE_URL:"postgresql://test@example.com/storvex_m6_genuine_test_20261125_273de3"
  }
 }).status,503);
});

test("preserves legacy route behavior outside M6",()=>{
 assert.equal(run({
  env:{STORVEX_M6_SELLER_FEE_APPROVAL_TEST_ENABLED:"false"}
 }).allowed,true);
});
