"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {readBuyerAuthorizedDisputeProgress:read}=require("../src/modules/marketplace/marketplaceBuyerAuthorizedDisputeRead");
const token="abcdefghij_1234567890-ABCDE";
test("feature disabled by default makes zero DB calls",async()=>{
  let n=0;const result=await read(token,{enabled:false,db:{$queryRaw:async()=>{n++}}});
  assert.equal(result.status,"UNAVAILABLE");assert.equal(n,0);
});
test("invalid token is rejected before DB",async()=>{
  let n=0;const result=await read("bad",{enabled:true,db:{$queryRaw:async()=>{n++}}});
  assert.equal(result.status,"UNAVAILABLE");assert.equal(n,0);
});
test("maps only authoritative server statuses",async()=>{
  for(const status of ["OPEN","UNDER_REVIEW","WAITING_FOR_BUYER","RESOLVED","CLOSED","NONE_RECORDED"]){
    const result=await read(token,{enabled:true,db:{$queryRaw:async()=>[{status}]}});
    assert.equal(result.status,status);
    assert.equal(typeof result.message,"string");
    assert.equal("caseId" in result,false);
  }
});
test("unknown ambiguous and invalid results fail closed",async()=>{
  for(const rows of [[],[{status:"APPROVED"}], [{status:"OPEN"},{status:"CLOSED"}],null,[{status:null}]]){
    assert.equal((await read(token,{enabled:true,db:{$queryRaw:async()=>rows}})).status,"UNAVAILABLE");
  }
});
test("errors are not surfaced",async()=>{
  const result=await read(token,{enabled:true,db:{$queryRaw:async()=>{throw Error("PRIVATE_DB_ERR")}}});
  assert.equal(result.status,"UNAVAILABLE");assert.ok(!JSON.stringify(result).includes("PRIVATE_DB_ERR"));
});
