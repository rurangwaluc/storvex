"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {readBuyerAuthorizedRefundProgress:read}=require("../src/modules/marketplace/marketplaceBuyerAuthorizedRefundRead");
const TOKEN="abcDEF_1234567890-token";

test("disabled by default denies all database reads",async()=>{
  let calls=0;
  const result=await read(TOKEN,{db:{$queryRaw:async()=>{calls++;}},enabled:false});
  assert.equal(result.status,"UNAVAILABLE");assert.equal(calls,0);
});
test("bad token never queries database",async()=>{
  let calls=0;
  const result=await read("bad",{db:{$queryRaw:async()=>{calls++;}},enabled:true});
  assert.equal(result.status,"UNAVAILABLE");assert.equal(calls,0);
});
test("approved server-only statuses map to truthful messages",async()=>{
  for(const status of ["NONE_RECORDED","REQUESTED","PROCESSING","SUCCEEDED","FAILED","CANCELLED"]){
    const value=await read(TOKEN,{enabled:true,db:{$queryRaw:async()=>[{status}]}});
    assert.equal(value.status,status);assert.ok(value.message);
  }
});
test("unknown or ambiguous financial status fails closed",async()=>{
  for(const status of ["REFUNDED","APPROVED", "PAID", null, 42]) {
    const value=await read(TOKEN,{enabled:true,db:{$queryRaw:async()=>[{status}]}});
    assert.equal(value.status,"UNAVAILABLE");
  }
});
test("backend failure fails closed without leaking errors",async()=>{
  const value=await read(TOKEN,{enabled:true,db:{$queryRaw:async()=>{throw Error("provider secret");}}});
  assert.equal(value.status,"UNAVAILABLE");
  assert.equal(JSON.stringify(value).includes("provider secret"),false);
});
