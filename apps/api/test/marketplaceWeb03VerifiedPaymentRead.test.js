"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { readBuyerVerifiedPaymentStatus: read } = require("../src/modules/marketplace/marketplaceBuyerVerifiedPaymentRead");
const request = Object.freeze({ id: "order-1", tenantId: "tenant-A", currency: "RWF", status: "COMPLETED" });
function db({ intentStatus="PAID", tx=true, attempt=true, refund=false, conflict=false }={}) {
 const calls=[];
 const intents=[{id:"intent-1",tenantId:conflict?"tenant-B":"tenant-A",requestId:"order-1",amount:125000n,currency:"RWF",status:intentStatus}];
 const transactions=tx?[{id:"tx-1",tenantId:"tenant-A",intentId:"intent-1",attemptId:"attempt-1",amount:125000n,currency:"RWF",verifiedAt:new Date()}]:[];
 const x={
  marketplacePaymentIntent:{findMany:async a=>{calls.push(["intent",a]);return intents;}},
  marketplaceVerifiedTransaction:{findMany:async a=>{calls.push(["transaction",a]);return transactions;}},
  marketplacePaymentAttempt:{findFirst:async a=>{calls.push(["attempt",a]);return attempt?{id:"attempt-1",verifiedAt:new Date()}:null;}},
  marketplaceRefund:{findFirst:async a=>{calls.push(["refund",a]);return refund?{id:"refund-1"}:null;}},
 }; return {x,calls};
}
test("disabled by default makes no financial reads",async()=>{
 const {x,calls}=db();
 const result=await read(request,{db:x,enabled:false});
 assert.equal(result.status,"UNAVAILABLE");assert.equal(calls.length,0);
});
test("valid independently verified transaction produces success",async()=>{
 const {x,calls}=db();const result=await read(request,{db:x,enabled:true});
 assert.equal(result.status,"SUCCESS");assert.equal(result.verified,true);
 assert.equal(calls.length,4);
 for(const [,a] of calls) assert.equal(a.where.tenantId,"tenant-A");
});
test("incomplete evidence never confirms payment",async()=>{
 for(const variant of [{tx:false,intentStatus:"PAID"},{attempt:false},{refund:true},{conflict:true},{intentStatus:"PROCESSING"}]){
  const {x}=db(variant);const result=await read(request,{db:x,enabled:true});
  assert.notEqual(result.status,"SUCCESS");
 }
});
test("backend states cover pending failed and cancelled without browser status",async()=>{
 for(const [input,expected] of [["CREATED","PENDING"],["PROCESSING","PENDING"],["FAILED","FAILED"],["CANCELLED","CANCELLED"],["EXPIRED","FAILED"]]){
  const {x}=db({intentStatus:input,tx:false});
  assert.equal((await read(request,{db:x,enabled:true})).status,expected);
 }
});
test("database error fails closed without leaking error details",async()=>{
 const {x}=db();x.marketplacePaymentIntent.findMany=async()=>{throw Object.assign(new Error("secret database path"),{code:"P2021"})};
 const result=await read(request,{db:x,enabled:true});
 assert.equal(result.status,"UNAVAILABLE");assert.equal(JSON.stringify(result).includes("secret"),false);
});
test("browser-supplied or missing seller identity cannot trigger financial read",async()=>{
 const {x,calls}=db();
 assert.equal((await read({id:"order-1",currency:"RWF"},{db:x,enabled:true})).status,"UNAVAILABLE");
 assert.equal(calls.length,0);
});
test("unknown status cannot be presented as verified",async()=>{
 const {x}=db({tx:false,intentStatus:"UNKNOWN"});
 assert.equal((await read(request,{db:x,enabled:true})).status,"UNAVAILABLE");
});
